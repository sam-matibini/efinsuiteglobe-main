// eFinMoney payroll rail for a connected organization.
//
// Actions (POST { action, organization_id, ... }):
//   settings → GET  /v1/payroll/settings (countries, wallets, auto-approve)
//   submit   → POST /v1/payroll/batches  (reference = local batch id)
//   sync     → GET  /v1/payroll/batches/{id}  (partner state is the truth)
//   cancel   → POST /v1/payroll/batches/{id}/cancel
//
// The link token is decrypted here and never leaves the server. Signed
// webhooks settle individual lines in `efinmoney-webhook`.
//
// Secrets: EFINMONEY_API_KEY, EFINMONEY_TOKEN_ENC_KEY.
import { createClient } from "npm:@supabase/supabase-js@2";
import { decryptToken, efinFetch, RECONNECT_CODES } from "../_shared/efinmoney.ts";
import {
  buildPayrollLines,
  currencyForCountry,
  localBatchStatus,
  localItemStatus,
} from "../_shared/efinmoney-payroll.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

class HttpError extends Error {
  constructor(public status: number, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

const nowIso = () => new Date().toISOString();

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anon = createClient(supabaseUrl, anonKey);
    const service = createClient(supabaseUrl, serviceRole, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "Missing authorization token");
    const { data: callerData, error: callerErr } = await anon.auth.getUser(token);
    if (callerErr || !callerData.user) throw new HttpError(401, "Invalid or expired session");
    const caller = callerData.user;

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");
    const orgId = String(body.organization_id ?? "");
    if (!orgId) throw new HttpError(400, "organization_id required");

    // Org members can read payroll settings and sync batches. Platform admins
    // (global `admin` role) can open any org, same as the eFinMoney connect flow.
    const assertOrgAccess = async () => {
      const { data: allowed, error: memberErr } = await service.rpc("is_org_member", {
        _user_id: caller.id,
        _org_id: orgId,
      });
      if (memberErr) console.error("efinmoney-payroll access check failed:", memberErr.message);
      if (allowed === true) return;

      const { data: platformAdmin } = await service.rpc("has_role", {
        _user_id: caller.id,
        _role: "admin",
      });
      if (platformAdmin !== true) throw new HttpError(403, "forbidden");
    };
    await assertOrgAccess();

    const loadToken = async (): Promise<string> => {
      const { data: link } = await service
        .from("efinmoney_links")
        .select("status, access_token_enc, scopes")
        .eq("organization_id", orgId)
        .maybeSingle();
      if (!link || link.status !== "connected" || !link.access_token_enc) {
        throw new HttpError(400, "not_connected", { code: "not_connected" });
      }
      if (Array.isArray(link.scopes) && !link.scopes.includes("payroll")) {
        throw new HttpError(403, "eFinMoney connection is missing the payroll scope. Reconnect in Settings → Payments.", {
          code: "scope_missing",
          reconnect_required: true,
        });
      }
      return await decryptToken(link.access_token_enc as string);
    };

    const markDisconnected = () =>
      service.from("efinmoney_links").update({
        status: "disconnected",
        access_token_enc: null,
        disconnected_at: nowIso(),
      }).eq("organization_id", orgId);

    /** Translate partner failures into a consistent client-facing error. */
    const assertPartnerSuccess = async (res: Response, result: any) => {
      if (result?.success) return result.data ?? {};
      const code = String(result?.code ?? "efinmoney_error");
      if (RECONNECT_CODES.has(code)) {
        await markDisconnected();
        throw new HttpError(401, "Your eFinMoney connection was revoked. Reconnect in Settings → Payments.", {
          code: "reconnect_required",
          reconnect_required: true,
        });
      }
      const details: Record<string, unknown> = { code };
      if (Array.isArray(result?.problems)) details.problems = result.problems;
      if (result?.request_id) details.request_id = result.request_id;
      if (code === "scope_missing") details.reconnect_required = true;
      throw new HttpError(res.status || 400, String(result?.error ?? "eFinMoney request failed"), details);
    };

    const loadBatch = async (batchId: string) => {
      const { data, error } = await service
        .from("payroll_payment_batches")
        .select("*")
        .eq("id", batchId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new HttpError(500, error.message);
      if (!data) throw new HttpError(404, "Payroll batch not found");
      return data as Record<string, any>;
    };

    /** Mirror a partner batch response onto the local batch and its lines. */
    const applySnapshot = async (batchId: string, snapshot: Record<string, any>) => {
      const internal = localBatchStatus(snapshot.status);
      const patch: Record<string, unknown> = {
        efinmoney_last_synced_at: nowIso(),
      };
      if (snapshot.id) patch.efinmoney_batch_id = snapshot.id;
      if (snapshot.status) patch.efinmoney_status = snapshot.status;
      if (Array.isArray(snapshot.totals)) patch.efinmoney_totals = snapshot.totals;
      if (snapshot.approval_mode !== undefined) patch.efinmoney_approval_mode = snapshot.approval_mode ?? null;
      if (snapshot.approved_at !== undefined) patch.efinmoney_approved_at = snapshot.approved_at ?? null;
      if (snapshot.completed_at !== undefined) patch.efinmoney_completed_at = snapshot.completed_at ?? null;
      if (internal) patch.status = internal;
      if (snapshot.status && ["completed", "partially_completed", "failed"].includes(snapshot.status)) {
        patch.completed_at = patch.completed_at ?? nowIso();
      }
      const { error } = await service.from("payroll_payment_batches").update(patch).eq("id", batchId);
      if (error) throw new HttpError(500, error.message);

      if (Array.isArray(snapshot.items)) {
        for (const line of snapshot.items) {
          const localStatus = localItemStatus(line?.status);
          const itemPatch: Record<string, unknown> = {};
          if (line?.id) itemPatch.efinmoney_item_id = line.id;
          if (localStatus) itemPatch.status = localStatus;
          if (line?.status) itemPatch.efinmoney_status = line.status;
          if (line?.fee !== undefined && line.fee !== null) itemPatch.efinmoney_fee = line.fee;
          if (line?.fee_is_final === true) itemPatch.fee_is_final = true;
          if (line?.paid_at) itemPatch.paid_at = line.paid_at;
          if (line?.failure_reason) itemPatch.failure_reason = line.failure_reason;
          if (Object.keys(itemPatch).length === 0) continue;
          const query = service.from("payroll_payment_items").update(itemPatch);
          if (line?.reference) await query.eq("id", line.reference);
          else if (line?.id) await query.eq("efinmoney_item_id", line.id);
          else await query.eq("batch_id", batchId);
        }
      }
      return patch;
    };

    if (action === "settings") {
      const linkToken = await loadToken();
      const { res, body: result } = await efinFetch("/v1/payroll/settings", {}, linkToken);
      const data = await assertPartnerSuccess(res, result);
      return json({ success: true, data });
    }

    if (action === "submit") {
      const batchId = String(body.batch_id ?? "");
      if (!batchId) throw new HttpError(400, "batch_id required");
      const batch = await loadBatch(batchId);

      // Retrying after a timeout is safe: the partner de-duplicates on the
      // local batch id. Return the partner's state instead of posting again.
      if (batch.efinmoney_batch_id) {
        const linkToken = await loadToken();
        const { res, body: result } = await efinFetch(
          `/v1/payroll/batches/${encodeURIComponent(batch.efinmoney_batch_id)}`, {}, linkToken,
        );
        const snapshot = await assertPartnerSuccess(res, result);
        const patch = await applySnapshot(batchId, snapshot);
        return json({ success: true, data: { ...snapshot, already_submitted: true, local_status: patch.status ?? batch.status } });
      }

      if (batch.provider !== "efinmoney") {
        throw new HttpError(400, "Only eFinMoney payroll batches can be submitted here");
      }
      if (batch.approval_state !== "approved") {
        throw new HttpError(403, "Batch must be approved before it is sent to eFinMoney");
      }
      if (!["draft", "approved"].includes(String(batch.status))) {
        throw new HttpError(400, `Cannot submit batch in status ${batch.status}`);
      }

      const { data: itemsRaw, error: itemsErr } = await service
        .from("payroll_payment_items")
        .select(
          "id, amount, currency, country, payout_method, bank_code, bank_name, mobile_network, payout_phone, employee_ref, status, efinmoney_item_id, employee:employees(id, first_name, last_name, employee_number, email, country, phone, bank_account, bank_institution)",
        )
        .eq("batch_id", batchId)
        .order("created_at", { ascending: true });
      if (itemsErr) throw new HttpError(500, itemsErr.message);
      const items = (itemsRaw ?? []) as Record<string, any>[];
      if (items.length === 0) throw new HttpError(400, "Batch has no payment items");

      const { lines, problems } = buildPayrollLines(items.map((item) => ({
        id: item.id,
        amount: item.amount,
        country: item.country ?? item.employee?.country,
        payout_method: item.payout_method,
        bank_code: item.bank_code,
        bank_name: item.bank_name,
        mobile_network: item.mobile_network,
        payout_phone: item.payout_phone,
        employee_ref: item.employee_ref,
        employee: Array.isArray(item.employee) ? item.employee[0] : item.employee,
      })));
      if (problems.length) {
        throw new HttpError(422, `${problems.length} payment(s) need fixing`, { problems });
      }

      const currencies = [...new Set(lines.map((line) => currencyForCountry(line.country)).filter(Boolean))] as string[];
      const payload: Record<string, unknown> = {
        reference: batch.id,
        description: `Payroll ${batch.batch_number}${batch.notes ? ` — ${batch.notes}` : ""}`,
        pay_date: String(batch.pay_date).slice(0, 10),
        items: lines,
        metadata: {
          source: "efinsuite",
          organization_id: orgId,
          batch_id: batch.id,
          batch_number: batch.batch_number,
        },
      };
      if (currencies.length === 1) payload.currency = currencies[0];

      const linkToken = await loadToken();
      const { res, body: result } = await efinFetch("/v1/payroll/batches", {
        method: "POST",
        body: JSON.stringify(payload),
      }, linkToken);
      const snapshot = await assertPartnerSuccess(res, result);

      await service.from("payroll_payment_batches").update({
        status: localBatchStatus(snapshot.status) ?? "processing",
        efinmoney_batch_id: snapshot.id ?? null,
        efinmoney_status: snapshot.status ?? "awaiting_approval",
        efinmoney_totals: Array.isArray(snapshot.totals) ? snapshot.totals : [],
        efinmoney_approval_mode: snapshot.approval_mode ?? null,
        efinmoney_submitted_at: nowIso(),
        efinmoney_last_event_at: snapshot.created_at ?? nowIso(),
        efinmoney_last_synced_at: nowIso(),
        efinmoney_error: null,
        efinmoney_error_code: null,
        submitted_at: nowIso(),
        submitted_by: caller.id,
      }).eq("id", batchId);

      const partnerByRef = new Map<string, Record<string, any>>(
        (Array.isArray(snapshot.items) ? snapshot.items : []).map((line: Record<string, any>) => [line.reference, line]),
      );
      for (const item of items) {
        const line = item.id ? partnerByRef.get(item.id) : undefined;
        await service.from("payroll_payment_items").update({
          status: "processing",
          efinmoney_item_id: line?.id ?? item.efinmoney_item_id ?? null,
          efinmoney_status: line?.status ?? "pending",
          efinmoney_fee: line?.fee ?? null,
          fee_is_final: line?.fee_is_final === true,
          provider_transfer_id: line?.id ?? item.id,
        }).eq("id", item.id);
      }

      await service.from("treasury_payment_audit").insert({
        organization_id: orgId,
        entity_type: "ap_batch",
        entity_id: batchId,
        action: "submit_efinmoney_payroll",
        actor_id: caller.id,
        ip_address: req.headers.get("x-forwarded-for") ?? null,
        before_state: { status: batch.status, provider: batch.provider },
        after_state: { status: "processing", efinmoney_status: snapshot.status ?? "awaiting_approval", reference: batch.id },
      });

      return json({
        success: true,
        data: { ...snapshot, idempotent_replay: result?.data?.idempotent_replay === true },
      }, 201);
    }

    if (action === "sync") {
      const batchId = String(body.batch_id ?? "");
      if (!batchId) throw new HttpError(400, "batch_id required");
      const batch = await loadBatch(batchId);
      const partnerId = batch.efinmoney_batch_id ?? batch.id;
      const linkToken = await loadToken();
      const { res, body: result } = await efinFetch(
        `/v1/payroll/batches/${encodeURIComponent(partnerId)}`, {}, linkToken,
      );
      const snapshot = await assertPartnerSuccess(res, result);
      const patch = await applySnapshot(batchId, snapshot);
      return json({ success: true, data: { ...snapshot, local_status: patch.status ?? batch.status } });
    }

    if (action === "cancel") {
      const batchId = String(body.batch_id ?? "");
      if (!batchId) throw new HttpError(400, "batch_id required");
      const batch = await loadBatch(batchId);
      const partnerId = batch.efinmoney_batch_id;
      if (!partnerId) throw new HttpError(400, "Batch has not been sent to eFinMoney yet");
      if (!["awaiting_approval", "approved"].includes(String(batch.efinmoney_status))) {
        throw new HttpError(409, "Batch can no longer be cancelled in eFinMoney", { code: "not_cancellable" });
      }
      const linkToken = await loadToken();
      const { res, body: result } = await efinFetch(
        `/v1/payroll/batches/${encodeURIComponent(partnerId)}/cancel`,
        { method: "POST" },
        linkToken,
      );
      const snapshot = await assertPartnerSuccess(res, result);
      await service.from("payroll_payment_batches").update({
        status: "cancelled",
        efinmoney_status: snapshot.status ?? "cancelled",
        efinmoney_last_synced_at: nowIso(),
      }).eq("id", batchId);
      await service.from("payroll_payment_items").update({
        status: "cancelled",
        efinmoney_status: "cancelled",
      }).eq("batch_id", batchId).eq("status", "processing");
      return json({ success: true, data: snapshot });
    }

    throw new HttpError(400, "unknown_action");
  } catch (err) {
    if (err instanceof HttpError) {
      return json({ success: false, error: err.message, ...(err.details ?? {}) }, err.status);
    }
    console.error("efinmoney-payroll error:", err);
    return json({ success: false, error: (err as Error)?.message || "Unexpected server error" }, 500);
  }
});
