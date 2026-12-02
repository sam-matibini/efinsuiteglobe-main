// eFinMoney connection for an organization (ported from eFinAuto).
//
// Actions (POST { action, organization_id, ... }):
//   start       → begin the hosted connect flow, returns { link_url }   (org admin/owner)
//   complete    → exchange the callback code for a link token         (org admin/owner)
//   cancel      → discard a pending connect `state`
//   status      → connection status + linked account                   (org member)
//   accounts    → virtual bank accounts on the linked eFinMoney account (org member)
//   balances    → wallet balances                                      (org member)
//   rates       → FX rates                                             (org member)
//   disconnect  → revoke the link token                               (org admin/owner)
//
// Secrets: EFINMONEY_API_KEY, EFINMONEY_TOKEN_ENC_KEY, and optionally
// EFINMONEY_ALLOWED_ORIGINS (comma-separated app origins allowed as the
// connect redirect target).
import { createClient } from "npm:@supabase/supabase-js@2";
import { decryptToken, efinFetch, encryptToken, RECONNECT_CODES } from "../_shared/efinmoney.ts";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const CALLBACK_PATH = "/settings/efinmoney/callback";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getAllowedOrigins(): string[] {
  const raw = Deno.env.get("EFINMONEY_ALLOWED_ORIGINS") || Deno.env.get("EFINMONEY_REDIRECT_URI") || "";
  return raw.split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
}

function deriveRedirectUri(req: Request): string {
  const allowed = getAllowedOrigins();
  const origin = (req.headers.get("origin") || "").replace(/\/$/, "");
  if (allowed.length > 0) {
    const base = origin && allowed.includes(origin) ? origin : allowed[0];
    return `${base}${CALLBACK_PATH}`;
  }
  if (origin) return `${origin}${CALLBACK_PATH}`;
  throw new Error("invalid_redirect_uri");
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const anon = createClient(supabaseUrl, anonKey);
    const service = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ success: false, error: "Missing authorization token" }, 401);
    const { data: callerData, error: callerErr } = await anon.auth.getUser(token);
    if (callerErr || !callerData.user) return json({ success: false, error: "Invalid or expired session" }, 401);
    const caller = callerData.user;

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");

    // Connecting / disconnecting the wallet is for the org's owner or admin;
    // any member may view status, balances and accounts. Platform admins
    // (global `admin` role) can open any org, so they pass both checks too.
    let platformAdmin: boolean | null = null;
    const isPlatformAdmin = async () => {
      if (platformAdmin !== null) return platformAdmin;
      const { data } = await service.rpc("has_role", { _user_id: caller.id, _role: "admin" });
      platformAdmin = data === true;
      return platformAdmin;
    };

    const assertOrgAccess = async (orgId: unknown, requireAdmin = false) => {
      if (!orgId || typeof orgId !== "string") throw new HttpError(400, "organization_id required");
      const { data: allowed, error } = requireAdmin
        ? await service.rpc("is_org_admin_or_owner", { p_org_id: orgId, p_user_id: caller.id })
        : await service.rpc("is_org_member", { _user_id: caller.id, _org_id: orgId });
      if (error) console.error("efinmoney access check failed:", error.message);
      if (allowed === true || await isPlatformAdmin()) return orgId;
      throw new HttpError(
        403,
        requireAdmin
          ? "Only organization owners, admins, or platform admins can do this"
          : "forbidden",
      );
    };

    const markDisconnected = (orgId: string) =>
      service
        .from("efinmoney_links")
        .update({ status: "disconnected", access_token_enc: null, disconnected_at: new Date().toISOString() })
        .eq("organization_id", orgId);

    const loadToken = async (orgId: string): Promise<string | null> => {
      const { data: link } = await service
        .from("efinmoney_links")
        .select("status, access_token_enc")
        .eq("organization_id", orgId)
        .maybeSingle();
      if (!link || link.status !== "connected" || !link.access_token_enc) return null;
      return await decryptToken(link.access_token_enc);
    };

    /** Authenticated read proxied to eFinMoney with reconnect handling. */
    const proxyRead = async (orgId: string, path: string) => {
      const linkToken = await loadToken(orgId);
      if (!linkToken) return json({ success: false, error: "not_connected", code: "not_connected" }, 400);
      const { res, body: rBody } = await efinFetch(path, {}, linkToken);
      if (!rBody?.success) {
        if (rBody?.code && RECONNECT_CODES.has(rBody.code)) {
          await markDisconnected(orgId);
          return json({ success: false, error: "reconnect_required", code: "reconnect_required" }, 401);
        }
        return json({ success: false, code: rBody?.code, error: rBody?.error }, res.status || 400);
      }
      await service
        .from("efinmoney_links")
        .update({ last_synced_at: new Date().toISOString() })
        .eq("organization_id", orgId);
      return json({ success: true, data: rBody.data });
    };

    if (action === "start") {
      const orgId = await assertOrgAccess(body.organization_id, true);
      const state = crypto.randomUUID();
      const redirect_uri = deriveRedirectUri(req);

      const { error: stErr } = await service.from("efinmoney_link_states").insert({
        state,
        organization_id: orgId,
        user_id: caller.id,
        redirect_uri,
        expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
      if (stErr) return json({ success: false, error: stErr.message }, 500);

      const { res, body: sBody } = await efinFetch("/v1/links/sessions", {
        method: "POST",
        body: JSON.stringify({ redirect_uri, state, external_ref: orgId }),
      });
      if (!sBody?.success) {
        await service.from("efinmoney_link_states").delete().eq("state", state);
        return json({ success: false, code: sBody?.code, error: sBody?.error || "failed_to_start" }, res.status || 400);
      }
      return json({
        success: true,
        data: { link_url: sBody.data.link_url, session_id: sBody.data.session_id, expires_at: sBody.data.expires_at },
      });
    }

    if (action === "complete") {
      const { state, session_id, code } = body;
      if (!state || !session_id || !code) return json({ success: false, error: "invalid_request" }, 400);
      const { data: st } = await service.from("efinmoney_link_states").select("*").eq("state", state).maybeSingle();
      if (!st) return json({ success: false, error: "invalid_state" }, 400);
      if (st.user_id && st.user_id !== caller.id) return json({ success: false, error: "forbidden" }, 403);
      if (new Date(st.expires_at).getTime() < Date.now()) {
        await service.from("efinmoney_link_states").delete().eq("state", state);
        return json({ success: false, error: "state_expired" }, 400);
      }
      const orgId = await assertOrgAccess(st.organization_id, true);

      const { res, body: tBody } = await efinFetch("/v1/links/token", {
        method: "POST",
        body: JSON.stringify({ session_id, code }),
      });
      await service.from("efinmoney_link_states").delete().eq("state", state);
      if (!tBody?.success) {
        return json({ success: false, code: tBody?.code, error: tBody?.error || "invalid_grant" }, res.status || 400);
      }
      const data = tBody.data;
      const now = new Date().toISOString();

      const { error: upErr } = await service.from("efinmoney_links").upsert({
        organization_id: orgId,
        user_id: caller.id,
        external_ref: orgId,
        link_id: data.link_id,
        access_token_enc: await encryptToken(data.access_token),
        scopes: data.scopes || ["accounts:read", "balances:read"],
        account_type: data.account?.type || null,
        account_name: data.account?.name || null,
        account_legal_name: data.account?.legal_name || null,
        account_country: data.account?.country || null,
        status: "connected",
        connected_at: now,
        last_synced_at: now,
        disconnected_at: null,
      }, { onConflict: "organization_id" });
      if (upErr) return json({ success: false, error: upErr.message }, 500);

      return json({ success: true, data: { status: "connected", account: data.account } });
    }

    if (action === "cancel") {
      if (body.state) {
        const { data: st } = await service.from("efinmoney_link_states").select("user_id").eq("state", body.state).maybeSingle();
        if (st && (!st.user_id || st.user_id === caller.id)) {
          await service.from("efinmoney_link_states").delete().eq("state", body.state);
        }
      }
      return json({ success: true });
    }

    if (action === "status") {
      const orgId = await assertOrgAccess(body.organization_id);
      const { data: link } = await service.from("efinmoney_links").select("*").eq("organization_id", orgId).maybeSingle();
      if (!link || link.status !== "connected" || !link.access_token_enc) {
        return json({ success: true, data: { status: "disconnected", reconnect_required: !!link?.disconnected_at } });
      }
      const linkToken = await decryptToken(link.access_token_enc);
      const { res, body: mBody } = await efinFetch("/v1/links/me", {}, linkToken);
      if (!mBody?.success) {
        if (mBody?.code && RECONNECT_CODES.has(mBody.code)) {
          await markDisconnected(orgId);
          return json({ success: true, data: { status: "disconnected", reconnect_required: true } });
        }
        return json({ success: false, code: mBody?.code, error: mBody?.error }, res.status || 400);
      }
      await service.from("efinmoney_links").update({ last_synced_at: new Date().toISOString() }).eq("organization_id", orgId);
      return json({
        success: true,
        data: {
          status: "connected",
          link_id: link.link_id,
          scopes: mBody.data?.scopes ?? link.scopes ?? [],
          account: {
            type: link.account_type,
            name: link.account_name,
            legal_name: link.account_legal_name,
            country: link.account_country,
          },
          connected_at: link.connected_at,
        },
      });
    }

    if (action === "accounts") {
      return await proxyRead(await assertOrgAccess(body.organization_id), "/v1/accounts");
    }

    if (action === "balances") {
      return await proxyRead(await assertOrgAccess(body.organization_id), "/v1/balances");
    }

    if (action === "rates") {
      const orgId = await assertOrgAccess(body.organization_id);
      const base = typeof body.base === "string" ? body.base : "";
      if (!base) return json({ success: false, error: "base_required" }, 400);
      const symbols = Array.isArray(body.symbols) ? body.symbols.join(",") : (typeof body.symbols === "string" ? body.symbols : "");
      const path = symbols
        ? `/v1/rates?base=${encodeURIComponent(base)}&symbols=${encodeURIComponent(symbols)}`
        : `/v1/rates/${encodeURIComponent(base)}`;
      let linkToken: string | undefined;
      try {
        linkToken = (await loadToken(orgId)) ?? undefined;
      } catch {
        linkToken = undefined;
      }
      const { res, body: rBody } = await efinFetch(path, {}, linkToken);
      if (rBody?.success === false) {
        return json({ success: false, code: rBody?.code, error: rBody?.error || "failed_to_fetch_rates" }, res.status || 400);
      }
      return json({ success: true, data: rBody?.data ?? rBody?.rates ?? rBody });
    }

    if (action === "disconnect") {
      const orgId = await assertOrgAccess(body.organization_id, true);
      try {
        const linkToken = await loadToken(orgId);
        if (linkToken) await efinFetch("/v1/links/me", { method: "DELETE" }, linkToken);
      } catch (_) {
        // best effort: always clear the local token below
      }
      await markDisconnected(orgId);
      return json({ success: true });
    }

    return json({ success: false, error: "unknown_action" }, 400);
  } catch (err: unknown) {
    if (err instanceof HttpError) return json({ success: false, error: err.message }, err.status);
    console.error("efinmoney error:", err);
    return json({ success: false, error: (err as Error)?.message || "Unexpected server error" }, 500);
  }
});
