// eFinMoney webhook receiver (ported from eFinAuto). This is the SOURCE OF
// TRUTH for eFinMoney payments: the payer's browser may never come back to
// efinsuite, but eFinMoney always delivers (and retries) the webhook.
//
// Required secrets:
//   EFINMONEY_WEBHOOK_SECRET  (whsec_... returned once by PUT /v1/webhook)
//   SUPABASE_SERVICE_ROLE_KEY (auto-provided by Supabase)
//
// Handled events:
//   payment_link.paid       → mark the payment link paid, record the invoice
//                             payment + journal entry (Dr Cash / Cr A/R)
//   payment_link.expired    → forget the hosted eFinMoney page so the next
//   payment_link.cancelled    "Pay with eFinMoney" click makes a fresh one.
//   payment_link.failed       The efinsuite link itself stays open: the payer
//                             can still pay another way.
//   payroll.batch.*         → mirror partner batch state (approval, cancel,
//                             retry, completion) onto payroll_payment_batches.
//   payroll.item.paid       → settle a payroll line, post its journal entry.
//   payroll.item.failed     → record the partner failure reason.
//   webhook.test            → acknowledge
import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyEfinSignature } from "../_shared/efinmoney.ts";
import { localBatchStatus, localItemStatus } from "../_shared/efinmoney-payroll.ts";
import { postEfinPayrollJournal } from "../_shared/payroll_journal.ts";
import { recordInvoicePayment } from "../_shared/invoice_payment.ts";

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

const TERMINAL_EVENTS = new Set([
  "payment_link.expired",
  "payment_link.cancelled",
  "payment_link.failed",
]);

const UUID_PREFIX_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

// A delivery that claimed the link this recently may still be writing its
// rows; duplicates inside this window are told to retry instead of racing.
const IN_FLIGHT_MS = 60_000;

interface EfinPaymentLink {
  id?: string;
  status?: string;
  amount?: number;
  currency?: string;
  reference?: string;
  short_code?: string;
  payer_name?: string | null;
  paid_at?: string | null;
}

interface EfinEvent {
  id?: string;
  type: string;
  created_at?: string;
  data?: {
    payment_link?: EfinPaymentLink;
    batch?: Record<string, any>;
    item?: Record<string, any>;
    retried_items?: Record<string, any>[];
    approval_mode?: string;
    [key: string]: any;
  };
}

type Admin = ReturnType<typeof createClient>;

function isoDay(value: string) {
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
}

/** eFinMoney batch `reference` is the local batch id; `id` is the partner id. */
async function findPayrollBatch(admin: Admin, event: EfinEvent): Promise<Record<string, any> | null> {
  const batch = event.data?.batch;
  const batchId = String(batch?.reference ?? event.data?.batch_reference ?? "");
  const partnerId = String(batch?.id ?? event.data?.batch_id ?? "");

  if (partnerId) {
    const { data } = await admin.from("payroll_payment_batches").select("*")
      .eq("efinmoney_batch_id", partnerId).maybeSingle();
    if (data) return data as Record<string, any>;
  }
  if (batchId) {
    const { data } = await admin.from("payroll_payment_batches").select("*")
      .eq("id", batchId).maybeSingle();
    if (data) return data as Record<string, any>;
    const { data: byNumber } = await admin.from("payroll_payment_batches").select("*")
      .eq("batch_number", batchId).maybeSingle();
    if (byNumber) return byNumber as Record<string, any>;
  }
  return null;
}

/** Bring one partner line into local state; optionally post its journal entry. */
async function applyPayrollItem(
  admin: Admin,
  batch: Record<string, any>,
  line: Record<string, any>,
  eventType: string,
): Promise<boolean> {
  let query = admin.from("payroll_payment_items").select("*");
  if (line?.reference) query = query.eq("id", String(line.reference));
  else if (line?.id) query = query.eq("efinmoney_item_id", String(line.id));
  else return false;
  const { data: item } = await query.maybeSingle();
  if (!item) return false;

  const status = localItemStatus(line?.status)
    ?? (eventType === "payroll.item.paid" ? "completed"
      : eventType === "payroll.item.failed" ? "failed" : null);
  const patch: Record<string, unknown> = {};
  if (status) patch.status = status;
  if (line?.status) patch.efinmoney_status = line.status;
  if (line?.id) {
    patch.efinmoney_item_id = line.id;
    patch.provider_transfer_id = line.id;
  }
  if (line?.fee !== undefined && line.fee !== null) {
    patch.efinmoney_fee = line.fee;
    patch.fee_is_final = line.fee_is_final === true;
  }
  if (line?.paid_at) patch.paid_at = line.paid_at;
  if (line?.failure_reason) patch.failure_reason = line.failure_reason;
  else if (status === "processing" || status === "completed") patch.failure_reason = null;

  if (status === "completed" && !item.journal_entry_id) {
    try {
      const result = await postEfinPayrollJournal(admin, {
        organizationId: batch.organization_id,
        batchNumber: batch.batch_number,
        itemId: item.id,
        employeeName: line?.employee_name ?? "",
        amount: Number(line?.amount ?? item.amount ?? 0),
        paidAt: String(line?.paid_at ?? new Date().toISOString()),
      });
      if (result.journalEntryId) patch.journal_entry_id = result.journalEntryId;
      if (result.skipped) {
        patch.metadata = {
          ...(item.metadata ?? {}),
          efinmoney: {
            ...((item.metadata as any)?.efinmoney ?? {}),
            fee: line?.fee ?? null,
            journal_skipped: result.skipped,
          },
        };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      patch.metadata = {
        ...(item.metadata ?? {}),
        efinmoney: {
          ...((item.metadata as any)?.efinmoney ?? {}),
          fee: line?.fee ?? null,
          journal_error: message,
        },
      };
    }
  }

  if (Object.keys(patch).length === 0) return false;
  const { error } = await admin.from("payroll_payment_items").update(patch).eq("id", item.id);
  return !error;
}

async function handlePayrollEvent(admin: Admin, event: EfinEvent, deliveryId: string | null) {
  if (deliveryId) {
    const { data: prior } = await admin.from("efinmoney_webhook_deliveries")
      .select("delivery_id").eq("delivery_id", deliveryId).maybeSingle();
    if (prior) return json({ ok: true, duplicate: true });
  }

  const batch = await findPayrollBatch(admin, event);
  const isItemEvent = event.type.startsWith("payroll.item.");
  if (!batch && !isItemEvent) {
    // Another partner on the same API key: acknowledge and ignore.
    if (deliveryId) {
      await admin.from("efinmoney_webhook_deliveries").upsert({
        delivery_id: deliveryId,
        event_type: event.type,
        event_created_at: event.created_at ?? null,
        payload: event,
      }, { onConflict: "delivery_id", ignoreDuplicates: true });
    }
    return json({ ok: true, ignored: true });
  }

  const batchData = event.data?.batch ?? {};
  const itemData = event.data?.item;
  const now = new Date().toISOString();
  let updated = false;

  if (batch) {
    const patch: Record<string, unknown> = {
      efinmoney_last_event_at: event.created_at ?? now,
    };
    if (batchData.id) patch.efinmoney_batch_id = batchData.id;
    if (batchData.status) patch.efinmoney_status = batchData.status;
    if (Array.isArray(batchData.totals)) patch.efinmoney_totals = batchData.totals;
    if (batchData.approval_mode !== undefined) patch.efinmoney_approval_mode = batchData.approval_mode ?? null;
    if (batchData.approved_at) patch.efinmoney_approved_at = batchData.approved_at;
    if (batchData.completed_at) patch.efinmoney_completed_at = batchData.completed_at;

    // Events can arrive out of order: never let an older batch event undo a
    // newer state (e.g. awaiting_approval arriving after completed).
    const stale = !!event.created_at && !!batch.efinmoney_last_event_at
      && Date.parse(event.created_at) < Date.parse(batch.efinmoney_last_event_at);

    if (!stale) {
      const internal = localBatchStatus(batchData.status);
      if (internal) patch.status = internal;
      if (event.type === "payroll.batch.approved") {
        if (event.data?.approval_mode) patch.efinmoney_approval_mode = event.data.approval_mode;
        if (!patch.efinmoney_approved_at) patch.efinmoney_approved_at = now;
      }
      if (event.type === "payroll.batch.rejected") {
        patch.status = "cancelled";
        patch.efinmoney_error = String(batchData.rejected_reason ?? "Employer rejected the payroll");
      }
      if (event.type === "payroll.batch.retried") {
        patch.status = "processing";
        const retried = new Set((event.data?.retried_items ?? []).map((line) => String(line?.reference ?? line?.id ?? "")));
        if (retried.size) {
          await admin.from("payroll_payment_items")
            .update({ status: "processing", failure_reason: null })
            .eq("batch_id", batch.id).in("id", [...retried]);
        }
      }
      if (event.type === "payroll.batch.completed") {
        patch.completed_at = batchData.completed_at ?? now;
      }
      const { error } = await admin.from("payroll_payment_batches").update(patch).eq("id", batch.id);
      if (error) return json({ error: error.message }, 500);
      updated = true;
    }

    // Full batch snapshots (webhook or sync fallback) settle any line the
    // dedicated item events have not reached yet.
    if (Array.isArray(batchData.items)) {
      for (const line of batchData.items) {
        await applyPayrollItem(admin, batch, line, event.type);
      }
    }

    await admin.from("treasury_payment_audit").insert({
      organization_id: batch.organization_id,
      entity_type: "ap_batch",
      entity_id: batch.id,
      action: `efinmoney_${event.type}`,
      ip_address: null,
      before_state: { status: batch.status, efinmoney_status: batch.efinmoney_status },
      after_state: { status: patch.status ?? batch.status, efinmoney_status: patch.efinmoney_status ?? batch.efinmoney_status },
    });
  }

  if (isItemEvent && itemData) {
    const targetBatch = batch ?? await findPayrollBatch(admin, event);
    if (!targetBatch) return json({ ok: true, ignored: true });
    updated = await applyPayrollItem(admin, targetBatch, itemData, event.type) || updated;
  }

  if (deliveryId) {
    await admin.from("efinmoney_webhook_deliveries").upsert({
      delivery_id: deliveryId,
      event_type: event.type,
      event_created_at: event.created_at ?? null,
      batch_id: batch?.id ?? null,
      payload: event,
      received_at: now,
    }, { onConflict: "delivery_id", ignoreDuplicates: true });
  }

  return json({ ok: true, updated });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const webhookSecret = Deno.env.get("EFINMONEY_WEBHOOK_SECRET");
  if (!webhookSecret) return json({ error: "EFINMONEY_WEBHOOK_SECRET is not configured" }, 500);

  const rawBody = await req.text();
  const signature = req.headers.get("X-Efin-Signature") ?? "";
  if (!(await verifyEfinSignature(rawBody, signature, webhookSecret))) {
    console.error("efinmoney-webhook: invalid signature");
    return json({ error: "Invalid eFinMoney signature" }, 401);
  }

  let event: EfinEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }
  if (!event?.type) return json({ error: "Missing event type" }, 400);

  const eventId = req.headers.get("X-Efin-Delivery") ?? event.id ?? null;
  if (event.type === "webhook.test") return json({ ok: true, test: true, event_id: eventId });
  if (event.type.startsWith("payroll.")) {
    try {
      const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      return await handlePayrollEvent(admin, event, eventId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("efinmoney-webhook payroll error:", message);
      // Non-2xx makes eFinMoney retry with the same delivery id.
      return json({ error: message }, 500);
    }
  }

  const pl = event.data?.payment_link;
  if (!pl?.id) return json({ ok: true, ignored: true });

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // The efinsuite link id leads the eFinMoney `reference`, so fall back to
    // it when the eFinMoney link id was never saved (e.g. the create call
    // timed out after eFinMoney made the link).
    const cols = "id, organization_id, reference, amount, currency, status, invoice_id, efinmoney_link_id, updated_at";
    let { data: link } = await admin.from("payment_links").select(cols).eq("efinmoney_link_id", pl.id).maybeSingle();
    const refId = pl.reference?.match(UUID_PREFIX_RE)?.[1];
    if (!link && refId) {
      ({ data: link } = await admin.from("payment_links").select(cols).eq("id", refId).maybeSingle());
    }

    // Links we never created (other integrations on the same partner
    // account): acknowledge and ignore.
    if (!link) return json({ ok: true, ignored: true });

    await admin.from("payment_link_events").insert({
      payment_link_id: link.id,
      event_type: `efinmoney_${event.type}`,
      payload: event,
    });

    if (TERMINAL_EVENTS.has(event.type)) {
      // Only forget the hosted page if it's the one this event is about.
      if (!link.efinmoney_link_id || link.efinmoney_link_id === pl.id) {
        await admin
          .from("payment_links")
          .update({ efinmoney_url: null, efinmoney_expires_at: null })
          .eq("id", link.id);
      }
      return json({ ok: true });
    }

    if (event.type !== "payment_link.paid") return json({ ok: true, ignored: true });

    // --- payment_link.paid ---------------------------------------------------
    const paidAt = pl.paid_at ?? new Date().toISOString();
    const amount = Number(pl.amount ?? link.amount ?? 0);
    const currency = String(pl.currency ?? link.currency ?? "CAD").toUpperCase();
    const reference = `EFM-${pl.short_code ?? pl.id}`;
    const paymentDate = isoDay(paidAt);
    const notes = `Paid online via eFinMoney (${link.reference})${pl.payer_name ? ` by ${pl.payer_name}` : ""}`;

    const loadInvoice = async () => {
      if (!link.invoice_id) return null;
      const { data } = await admin
        .from("invoices")
        .select("id, organization_id, customer_id, total, amount_paid, balance_due, currency")
        .eq("id", link.invoice_id)
        .maybeSingle();
      return data;
    };

    const record = async () => {
      const invoice = await loadInvoice();
      if (!invoice) return null;
      return await recordInvoicePayment(admin, {
        invoice,
        amount,
        currency,
        paymentDate,
        reference,
        paymentMethod: "efinmoney",
        notes,
        // The money is in the organization's own eFinMoney wallet, not an
        // efinsuite virtual account.
        skipVirtualAccountCredit: true,
      });
    };

    // Atomically claim the link: eFinMoney can deliver the same event more
    // than once (even concurrently), and only one delivery may settle it.
    const previousStatus = link.status;
    const { data: claimed, error: claimErr } = await admin
      .from("payment_links")
      .update({
        status: "paid",
        paid_at: paidAt,
        efinmoney_link_id: link.efinmoney_link_id ?? pl.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", link.id)
      .neq("status", "paid")
      .select("id");
    if (claimErr) {
      console.error("efinmoney-webhook: failed to mark link paid:", claimErr.message);
      return json({ error: claimErr.message }, 500);
    }

    if (!claimed?.length) {
      // Already paid: an earlier (or concurrent) delivery, or another payment
      // method. recordInvoicePayment is idempotent on invoice + reference, so
      // backfill the payment only if this eFinMoney payment isn't on file.
      if (!link.invoice_id) return json({ ok: true, duplicate: true });
      const { data: existing } = await admin
        .from("customer_payments")
        .select("id")
        .eq("invoice_id", link.invoice_id)
        .eq("reference", reference)
        .maybeSingle();
      if (existing) return json({ ok: true, duplicate: true });
      const claimedAt = Date.parse(String(link.updated_at ?? ""));
      if (Number.isFinite(claimedAt) && Date.now() - claimedAt < IN_FLIGHT_MS) {
        return json({ error: "Payment is still being recorded; retry later" }, 503);
      }
      // Real money arrived, so it's recorded even if the invoice was already
      // settled another way (shows as an overpayment to refund or apply).
      const result = await record();
      if (result?.status === "payment_insert_failed") return json({ error: "payment insert failed" }, 500);
      return json({ ok: true, duplicate: true, backfilled: true, payment: result });
    }

    const result = await record();
    if (result?.status === "payment_insert_failed") {
      // Undo the claim so eFinMoney's retry can process the event again.
      await admin.from("payment_links").update({ status: previousStatus, paid_at: null }).eq("id", link.id);
      return json({ error: "payment insert failed" }, 500);
    }

    return json({ ok: true, payment: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("efinmoney-webhook error:", message);
    return json({ error: message }, 500);
  }
});
