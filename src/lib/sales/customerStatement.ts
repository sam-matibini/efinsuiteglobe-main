/**
 * Customer account statement builder.
 *
 * Pure functions (no Supabase, no React) so the numbers can be tested and
 * reused by the page, the PDF and the Excel export.
 *
 * Two statement types:
 *  - "activity" (balance forward): opening balance at the start date, every
 *    invoice, payment and credit note in the period with a running balance,
 *    and the closing balance at the end date.
 *  - "open_items": only invoices still unpaid at the end date, with what was
 *    paid against each and what is left.
 *
 * Both include an aging summary as at the end date. Credits are matched to
 * the invoice they name first, then to the oldest open invoices (FIFO), so
 * the aging total always equals the closing balance.
 *
 * Reconciliation: some online payment paths (card/EFT webhooks) increase an
 * invoice's amount_paid without writing a customer_payments row. The builder
 * detects that gap and shows it as "Payment received (online)" dated when the
 * invoice was paid, so the statement agrees with invoice balances.
 */

export type StatementType = "activity" | "open_items";

export interface StatementInvoice {
  id: string;
  invoice_number: string;
  invoice_date: string; // yyyy-mm-dd
  due_date: string;
  total: number;
  amount_paid: number;
  balance_due: number;
  currency: string;
  status: string;
  deleted_at?: string | null;
  paid_at?: string | null;
  updated_at?: string | null;
  order_number?: string | null;
  subject?: string | null;
}

export interface StatementPayment {
  id: string;
  payment_date: string;
  amount: number;
  invoice_id: string | null;
  reference?: string | null;
  payment_method?: string | null;
  /** Usually not stored on the row — resolved from the invoice or customer. */
  currency?: string | null;
}

export interface StatementCreditNote {
  id: string;
  credit_note_number: string;
  credit_note_date: string;
  total: number;
  amount_applied: number;
  balance_remaining: number;
  currency: string;
  status: string;
  invoice_id: string | null;
  reason?: string | null;
}

export type StatementLineKind = "opening" | "invoice" | "payment" | "online_payment" | "credit_note";

export interface StatementLine {
  date: string;
  kind: StatementLineKind;
  reference: string;
  description: string;
  dueDate?: string;
  /** Amount charged to the customer (invoices). */
  debit: number;
  /** Amount credited (payments, credit notes). */
  credit: number;
  balance: number;
}

export interface OpenItemLine {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  total: number;
  paid: number;
  outstanding: number;
  daysOverdue: number;
}

export interface AgingBuckets {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
  /** Credits not matched to any open invoice (shown as a negative). */
  unapplied: number;
  total: number;
}

export interface StatementResult {
  type: StatementType;
  currency: string;
  periodStart: string;
  periodEnd: string;
  openingBalance: number;
  totalInvoiced: number;
  totalPaid: number;
  totalCredited: number;
  closingBalance: number;
  /** Amount now overdue at the end date. */
  overdue: number;
  lines: StatementLine[];
  openItems: OpenItemLine[];
  aging: AgingBuckets;
  /**
   * Customer balance from the invoice and credit-note records (balance_due,
   * balance_remaining, unallocated payments). Only comparable when the end
   * date is today or later.
   */
  recordBalance: number;
  reconciles: boolean;
  /** Other currencies this customer has activity in (offer a switch). */
  otherCurrencies: string[];
  warnings: string[];
}

export interface BuildStatementInput {
  invoices: StatementInvoice[];
  payments: StatementPayment[];
  creditNotes: StatementCreditNote[];
  periodStart: string;
  periodEnd: string;
  type?: StatementType;
  /** Statement currency. Defaults to the customer's currency, else the org's. */
  currency?: string;
  customerCurrency?: string | null;
  orgCurrency?: string | null;
  /** "Today" for the reconciliation check — injectable for tests. */
  today?: string;
}

const EXCLUDED_INVOICE_STATUSES = new Set(["draft", "void", "cancelled", "canceled"]);
const EXCLUDED_CREDIT_STATUSES = new Set(["draft", "void", "cancelled", "canceled"]);
const EPS = 0.005;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** yyyy-mm-dd from a date or timestamp string, without timezone shifting. */
export function dateOnly(value: string | null | undefined): string {
  if (!value) return "";
  return value.slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

const KIND_ORDER: Record<StatementLineKind, number> = {
  opening: 0,
  invoice: 1,
  credit_note: 2,
  payment: 3,
  online_payment: 4,
};

interface Movement {
  date: string;
  kind: Exclude<StatementLineKind, "opening">;
  reference: string;
  description: string;
  dueDate?: string;
  debit: number;
  credit: number;
  /** For credits: invoice the credit names (allocated to it first). */
  invoiceId?: string | null;
  /** For invoices. */
  id?: string;
}

export function buildCustomerStatement(input: BuildStatementInput): StatementResult {
  const type = input.type ?? "activity";
  const { periodStart, periodEnd } = input;
  const warnings: string[] = [];

  const validInvoices = input.invoices.filter(
    (i) => !i.deleted_at && !EXCLUDED_INVOICE_STATUSES.has((i.status || "").toLowerCase()),
  );
  const validCredits = input.creditNotes.filter(
    (c) => !EXCLUDED_CREDIT_STATUSES.has((c.status || "").toLowerCase()),
  );

  // Resolve payment currency from its invoice, then the customer, then the org.
  const invoiceById = new Map(input.invoices.map((i) => [i.id, i]));
  const fallbackCurrency = input.customerCurrency || input.orgCurrency || validInvoices[0]?.currency || "USD";
  const paymentCurrency = (p: StatementPayment) =>
    p.currency || (p.invoice_id ? invoiceById.get(p.invoice_id)?.currency : null) || fallbackCurrency;

  const allCurrencies = new Set<string>([
    ...validInvoices.map((i) => i.currency),
    ...validCredits.map((c) => c.currency),
    ...input.payments.map(paymentCurrency),
  ]);
  const currency =
    input.currency ||
    (input.customerCurrency && allCurrencies.has(input.customerCurrency) ? input.customerCurrency : null) ||
    (allCurrencies.size === 1 ? [...allCurrencies][0] : null) ||
    input.customerCurrency ||
    input.orgCurrency ||
    "USD";
  const otherCurrencies = [...allCurrencies].filter((c) => c && c !== currency).sort();

  const invoices = validInvoices.filter((i) => i.currency === currency);
  const credits = validCredits.filter((c) => c.currency === currency);
  const payments = input.payments.filter((p) => paymentCurrency(p) === currency);

  // ── Unrecorded online payments ────────────────────────────────────────────
  // Per invoice, amount_paid that is not explained by a recorded payment.
  // Applied credit notes also sit in amount_paid, so take those out first —
  // from the invoice the credit note names, then oldest invoices first.
  const recordedByInvoice = new Map<string, number>();
  for (const p of payments) {
    if (p.invoice_id) recordedByInvoice.set(p.invoice_id, (recordedByInvoice.get(p.invoice_id) ?? 0) + Number(p.amount));
  }
  const unexplained = new Map<string, number>();
  for (const inv of invoices) {
    const gap = Number(inv.amount_paid) - (recordedByInvoice.get(inv.id) ?? 0);
    if (gap > EPS) unexplained.set(inv.id, gap);
  }
  let creditAppliedPool = 0;
  for (const c of credits) {
    let applied = Number(c.amount_applied) || 0;
    if (applied <= EPS) continue;
    if (c.invoice_id && unexplained.has(c.invoice_id)) {
      const take = Math.min(applied, unexplained.get(c.invoice_id)!);
      unexplained.set(c.invoice_id, unexplained.get(c.invoice_id)! - take);
      applied -= take;
    }
    creditAppliedPool += applied;
  }
  const invoicesOldestFirst = [...invoices].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date));
  for (const inv of invoicesOldestFirst) {
    if (creditAppliedPool <= EPS) break;
    const gap = unexplained.get(inv.id) ?? 0;
    if (gap <= EPS) continue;
    const take = Math.min(gap, creditAppliedPool);
    unexplained.set(inv.id, gap - take);
    creditAppliedPool -= take;
  }

  // ── Movements ─────────────────────────────────────────────────────────────
  const movements: Movement[] = [];
  for (const inv of invoices) {
    movements.push({
      date: dateOnly(inv.invoice_date),
      kind: "invoice",
      reference: inv.invoice_number,
      description: inv.subject || inv.order_number || "",
      dueDate: dateOnly(inv.due_date),
      debit: round2(Number(inv.total)),
      credit: 0,
      id: inv.id,
    });
  }
  for (const p of payments) {
    const inv = p.invoice_id ? invoiceById.get(p.invoice_id) : undefined;
    movements.push({
      date: dateOnly(p.payment_date),
      kind: "payment",
      reference: p.reference || "",
      description: inv ? inv.invoice_number : "",
      debit: 0,
      credit: round2(Number(p.amount)),
      invoiceId: p.invoice_id,
    });
  }
  for (const inv of invoices) {
    const gap = round2(unexplained.get(inv.id) ?? 0);
    if (gap <= EPS) continue;
    movements.push({
      date: dateOnly(inv.paid_at) || dateOnly(inv.updated_at) || dateOnly(inv.invoice_date),
      kind: "online_payment",
      reference: "",
      description: inv.invoice_number,
      debit: 0,
      credit: gap,
      invoiceId: inv.id,
    });
  }
  for (const c of credits) {
    const inv = c.invoice_id ? invoiceById.get(c.invoice_id) : undefined;
    movements.push({
      date: dateOnly(c.credit_note_date),
      kind: "credit_note",
      reference: c.credit_note_number,
      description: inv ? inv.invoice_number : c.reason || "",
      debit: 0,
      credit: round2(Number(c.total)),
      invoiceId: c.invoice_id,
    });
  }
  movements.sort((a, b) => a.date.localeCompare(b.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

  const upToEnd = movements.filter((m) => m.date <= periodEnd);
  const before = upToEnd.filter((m) => m.date < periodStart);
  const inPeriod = upToEnd.filter((m) => m.date >= periodStart);

  const net = (ms: Movement[]) => round2(ms.reduce((s, m) => s + m.debit - m.credit, 0));
  const openingBalance = net(before);

  const lines: StatementLine[] = [
    {
      date: periodStart,
      kind: "opening",
      reference: "",
      description: "",
      debit: 0,
      credit: 0,
      balance: openingBalance,
    },
  ];
  let running = openingBalance;
  for (const m of inPeriod) {
    running = round2(running + m.debit - m.credit);
    lines.push({
      date: m.date,
      kind: m.kind,
      reference: m.reference,
      description: m.description,
      dueDate: m.dueDate,
      debit: m.debit,
      credit: m.credit,
      balance: running,
    });
  }
  const closingBalance = round2(running);

  // ── Open items and aging as at the end date ───────────────────────────────
  const invoiceMovs = upToEnd.filter((m) => m.kind === "invoice");
  const remaining = new Map<string, number>(invoiceMovs.map((m) => [m.id!, m.debit]));
  let unallocated = 0;
  const credited = upToEnd.filter((m) => m.credit > 0);
  // Pass 1: credits that name an invoice.
  for (const m of credited) {
    let amount = m.credit;
    if (m.invoiceId && remaining.has(m.invoiceId)) {
      const take = Math.min(amount, remaining.get(m.invoiceId)!);
      remaining.set(m.invoiceId, round2(remaining.get(m.invoiceId)! - take));
      amount = round2(amount - take);
    }
    unallocated = round2(unallocated + amount);
  }
  // Pass 2: everything else, oldest invoice first.
  const byAge = [...invoiceMovs].sort(
    (a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date) || a.date.localeCompare(b.date),
  );
  for (const m of byAge) {
    if (unallocated <= EPS) break;
    const left = remaining.get(m.id!)!;
    if (left <= EPS) continue;
    const take = Math.min(left, unallocated);
    remaining.set(m.id!, round2(left - take));
    unallocated = round2(unallocated - take);
  }

  const aging: AgingBuckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, unapplied: 0, total: 0 };
  const openItems: OpenItemLine[] = [];
  for (const m of invoiceMovs) {
    const left = remaining.get(m.id!)!;
    if (left <= EPS) continue;
    const due = m.dueDate || m.date;
    const days = daysBetween(due, periodEnd);
    if (days <= 0) aging.current += left;
    else if (days <= 30) aging.d1_30 += left;
    else if (days <= 60) aging.d31_60 += left;
    else if (days <= 90) aging.d61_90 += left;
    else aging.d90_plus += left;
    openItems.push({
      invoiceId: m.id!,
      invoiceNumber: m.reference,
      invoiceDate: m.date,
      dueDate: due,
      total: m.debit,
      paid: round2(m.debit - left),
      outstanding: round2(left),
      daysOverdue: Math.max(0, days),
    });
  }
  openItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.invoiceDate.localeCompare(b.invoiceDate));
  aging.unapplied = round2(-unallocated);
  (["current", "d1_30", "d31_60", "d61_90", "d90_plus"] as const).forEach((k) => (aging[k] = round2(aging[k])));
  aging.total = round2(aging.current + aging.d1_30 + aging.d31_60 + aging.d61_90 + aging.d90_plus + aging.unapplied);
  const overdue = round2(aging.d1_30 + aging.d31_60 + aging.d61_90 + aging.d90_plus);

  // ── Reconciliation to the records ─────────────────────────────────────────
  // Payments not tied to a live invoice in this currency sit on account.
  const validInvoiceIds = new Set(invoices.map((i) => i.id));
  const recordBalance = round2(
    invoices.reduce((s, i) => s + Number(i.balance_due), 0) -
      credits.reduce((s, c) => s + Number(c.balance_remaining), 0) -
      payments.filter((p) => !p.invoice_id || !validInvoiceIds.has(p.invoice_id)).reduce((s, p) => s + Number(p.amount), 0),
  );
  const fullBalance = net(movements);
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const comparable = periodEnd >= today;
  const reconciles = !comparable || Math.abs(fullBalance - recordBalance) < 0.01;
  if (!reconciles) {
    warnings.push(
      `The statement balance (${fullBalance.toFixed(2)}) differs from the invoice records (${recordBalance.toFixed(2)}) by ${round2(
        fullBalance - recordBalance,
      ).toFixed(2)}. Check for payments or credit notes recorded against invoices in another currency, or edited invoice totals.`,
    );
  }
  if (otherCurrencies.length) {
    warnings.push(`This customer also has transactions in ${otherCurrencies.join(", ")}. Each currency has its own statement.`);
  }

  const sum = (ms: Movement[], k: "debit" | "credit", kinds: Movement["kind"][]) =>
    round2(ms.filter((m) => kinds.includes(m.kind)).reduce((s, m) => s + m[k], 0));

  return {
    type,
    currency,
    periodStart,
    periodEnd,
    openingBalance,
    totalInvoiced: sum(inPeriod, "debit", ["invoice"]),
    totalPaid: sum(inPeriod, "credit", ["payment", "online_payment"]),
    totalCredited: sum(inPeriod, "credit", ["credit_note"]),
    closingBalance,
    overdue,
    lines,
    openItems,
    aging,
    recordBalance,
    reconciles,
    otherCurrencies,
    warnings,
  };
}
