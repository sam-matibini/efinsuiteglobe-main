// eFinMoney webhook receiver (ported from eFinAuto). This is the SOURCE OF
// TRUTH for recording an eFinMoney payment: the payer's browser may never
// come back to efinsuite, but eFinMoney always delivers (and retries) the
// webhook.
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
//   webhook.test            → acknowledge
import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyEfinSignature } from "../_shared/efinmoney.ts";
import { recordInvoicePayment } from "../_shared/invoice_payment.ts";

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

function isoDay(value: string) {
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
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

  let event: { id?: string; type: string; data?: { payment_link?: EfinPaymentLink } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  const eventId = event.id ?? req.headers.get("X-Efin-Delivery") ?? null;
  if (event.type === "webhook.test") return json({ ok: true, test: true, event_id: eventId });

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
