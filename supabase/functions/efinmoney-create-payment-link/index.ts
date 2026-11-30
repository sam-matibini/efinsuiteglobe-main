// Creates (or reuses) an eFinMoney hosted payment link for an open efinsuite
// payment link and returns its URL. The payer is sent there from /pay/:id.
//
// Money is collected straight into the organization's own connected
// eFinMoney wallet; efinsuite never holds the funds. `efinmoney-webhook` is
// the source of truth for recording the payment.
//
// Public endpoint (verify_jwt = false): the payer is not authenticated. Only
// the payment link id is accepted and only 'open', unexpired links are
// honoured, so this can't be used to charge arbitrary amounts.
//
// Secrets: EFINMONEY_API_KEY, EFINMONEY_TOKEN_ENC_KEY, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from "npm:@supabase/supabase-js@2";
import { decryptToken, efinFetch, RECONNECT_CODES } from "../_shared/efinmoney.ts";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

/** Currencies eFinMoney payment links accept, with their minimum amounts. */
const MIN_AMOUNTS: Record<string, number> = {
  CAD: 2,
  USD: 2,
  GHS: 10,
  KES: 10,
  ZMW: 10,
  NGN: 100,
};

const MAX_EXPIRES_IN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const { payment_link_id } = await req.json().catch(() => ({}));
    if (!payment_link_id || typeof payment_link_id !== "string") {
      return json({ error: "payment_link_id is required" }, 400);
    }

    if (!Deno.env.get("EFINMONEY_API_KEY")) {
      return json({ error: "eFinMoney is not configured on this server." }, 500);
    }

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: link, error } = await admin
      .from("payment_links")
      .select(
        "id, organization_id, reference, amount, currency, description, status, invoice_id, payer_name, expires_at, efinmoney_link_id, efinmoney_url, efinmoney_expires_at",
      )
      .eq("id", payment_link_id)
      .maybeSingle();

    if (error) return json({ error: error.message }, 500);
    if (!link) return json({ error: "This payment link is no longer available." }, 404);
    if (link.status !== "open") return json({ error: `This payment link is ${link.status}.` }, 400);
    const now = Date.now();
    if (link.expires_at && new Date(link.expires_at).getTime() <= now) {
      return json({ error: "This payment link has expired." }, 400);
    }

    // Reuse the hosted eFinMoney page while it is still valid. Expired /
    // cancelled eFinMoney links are cleared by the webhook.
    if (
      link.efinmoney_url &&
      (!link.efinmoney_expires_at || new Date(link.efinmoney_expires_at).getTime() > now + 60_000)
    ) {
      return json({ url: link.efinmoney_url, reused: true });
    }

    const amount = Math.round(Number(link.amount) * 100) / 100;
    const currency = String(link.currency || "CAD").toUpperCase();
    const minAmount = MIN_AMOUNTS[currency];
    if (minAmount === undefined) {
      return json(
        {
          error: `eFinMoney doesn't support ${currency} payments. Supported currencies: ${Object.keys(MIN_AMOUNTS).join(", ")}.`,
          code: "invalid_currency",
        },
        400,
      );
    }
    if (!(amount >= minAmount)) {
      return json(
        { error: `The minimum eFinMoney payment for ${currency} is ${minAmount}.`, code: "invalid_amount" },
        400,
      );
    }

    // The organization's own connected eFinMoney account collects the money.
    const { data: efinLink } = await admin
      .from("efinmoney_links")
      .select("status, access_token_enc")
      .eq("organization_id", link.organization_id)
      .maybeSingle();
    if (efinLink?.status !== "connected" || !efinLink.access_token_enc) {
      return json(
        { error: "This merchant doesn't accept eFinMoney payments right now.", code: "connect_required" },
        400,
      );
    }
    const linkToken = await decryptToken(efinLink.access_token_enc);

    // Never let the eFinMoney page outlive the efinsuite link.
    let expiresInDays = MAX_EXPIRES_IN_DAYS;
    if (link.expires_at) {
      const days = Math.floor((new Date(link.expires_at).getTime() - now) / DAY_MS);
      expiresInDays = Math.max(1, Math.min(MAX_EXPIRES_IN_DAYS, days));
    }

    // eFinMoney treats a repeated `reference` as an idempotent replay, so a
    // replacement for an earlier (expired/cancelled) eFinMoney link needs a
    // fresh one. The webhook maps either form back via its leading UUID.
    const reference = link.efinmoney_link_id ? `${link.id}-${now.toString(36)}` : link.id;
    const description = (link.description || `Payment ${link.reference}`).slice(0, 280);

    const { res: efinRes, body: efinBody } = await efinFetch(
      "/v1/payment-links",
      {
        method: "POST",
        body: JSON.stringify({
          amount,
          currency,
          reference,
          description,
          customer_name: link.payer_name || undefined,
          expires_in_days: expiresInDays,
        }),
      },
      linkToken,
    );

    if (!efinBody?.success || !efinBody.data?.url) {
      console.error("eFinMoney payment link error:", JSON.stringify(efinBody));
      await admin.from("payment_link_events").insert({
        payment_link_id: link.id,
        event_type: "efinmoney_link_failed",
        payload: efinBody ?? {},
      });
      const code = efinBody?.code as string | undefined;
      if (code && RECONNECT_CODES.has(code)) {
        await admin
          .from("efinmoney_links")
          .update({ status: "disconnected", access_token_enc: null, disconnected_at: new Date().toISOString() })
          .eq("organization_id", link.organization_id);
        return json({ error: "This merchant's eFinMoney connection has expired. Please pay another way.", code }, 400);
      }
      if (code === "scope_missing") {
        return json(
          { error: "This merchant hasn't enabled eFinMoney payment links yet. Please pay another way.", code },
          400,
        );
      }
      if (code === "no_wallet") {
        return json({ error: `This merchant can't accept ${currency} through eFinMoney. Please pay another way.`, code }, 400);
      }
      return json(
        { error: efinBody?.error || "eFinMoney could not start the payment.", code, request_id: efinBody?.request_id },
        efinRes.status === 429 ? 429 : 502,
      );
    }

    const efin = efinBody.data;
    await admin
      .from("payment_links")
      .update({
        efinmoney_link_id: efin.id ?? null,
        efinmoney_short_code: efin.short_code ?? null,
        efinmoney_url: efin.url,
        efinmoney_expires_at: efin.expires_at ?? null,
      })
      .eq("id", link.id);

    await admin.from("payment_link_events").insert({
      payment_link_id: link.id,
      event_type: "efinmoney_link_created",
      payload: efin,
    });

    return json({ url: efin.url, efinmoney_link_id: efin.id ?? null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("efinmoney-create-payment-link error:", message);
    return json({ error: message }, 500);
  }
});
