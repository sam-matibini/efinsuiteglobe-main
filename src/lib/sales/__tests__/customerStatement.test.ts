import { describe, it, expect } from "vitest";
import {
  buildCustomerStatement,
  type StatementInvoice,
  type StatementPayment,
  type StatementCreditNote,
} from "@/lib/sales/customerStatement";

const inv = (o: Partial<StatementInvoice> & { id: string; total: number }): StatementInvoice => ({
  invoice_number: `INV-${o.id}`,
  invoice_date: "2026-10-01",
  due_date: "2026-10-31",
  amount_paid: 0,
  balance_due: o.total,
  currency: "NGN",
  status: "sent",
  ...o,
});

const base = { periodStart: "2026-11-01", periodEnd: "2026-11-30", today: "2026-11-30", orgCurrency: "NGN" };

describe("buildCustomerStatement — balance forward", () => {
  const invoices = [
    inv({ id: "1", total: 100_000, invoice_date: "2026-09-10", due_date: "2026-10-10", amount_paid: 100_000, balance_due: 0 }),
    inv({ id: "2", total: 250_000, invoice_date: "2026-10-15", due_date: "2026-11-14", amount_paid: 50_000, balance_due: 200_000 }),
    inv({ id: "3", total: 80_000, invoice_date: "2026-11-20", due_date: "2026-12-20" }),
  ];
  const payments: StatementPayment[] = [
    { id: "p1", payment_date: "2026-10-05", amount: 100_000, invoice_id: "1", reference: "TRF-1" },
    { id: "p2", payment_date: "2026-11-05", amount: 50_000, invoice_id: "2", reference: "TRF-2" },
  ];
  const s = buildCustomerStatement({ ...base, invoices, payments, creditNotes: [] });

  it("computes opening, period totals and closing", () => {
    expect(s.openingBalance).toBe(250_000); // 100k + 250k − 100k
    expect(s.totalInvoiced).toBe(80_000);
    expect(s.totalPaid).toBe(50_000);
    expect(s.closingBalance).toBe(280_000);
    expect(s.lines.map((l) => l.kind)).toEqual(["opening", "payment", "invoice"]);
    expect(s.lines.at(-1)!.balance).toBe(280_000);
  });

  it("ages the balance at the end date and the aging total equals the closing balance", () => {
    expect(s.aging.d1_30).toBe(200_000); // INV-2 due 14 Nov, 16 days overdue
    expect(s.aging.current).toBe(80_000);
    expect(s.aging.total).toBe(s.closingBalance);
    expect(s.overdue).toBe(200_000);
  });

  it("reconciles to invoice balances", () => {
    expect(s.recordBalance).toBe(280_000);
    expect(s.reconciles).toBe(true);
    expect(s.warnings).toEqual([]);
  });

  it("open items lists only unpaid invoices", () => {
    expect(s.openItems.map((o) => [o.invoiceNumber, o.paid, o.outstanding, o.daysOverdue])).toEqual([
      ["INV-2", 50_000, 200_000, 16],
      ["INV-3", 0, 80_000, 0],
    ]);
  });
});

describe("buildCustomerStatement — edge cases", () => {
  it("skips draft, void and deleted invoices", () => {
    const s = buildCustomerStatement({
      ...base,
      invoices: [
        inv({ id: "d", total: 10, status: "draft" }),
        inv({ id: "v", total: 20, status: "void" }),
        inv({ id: "x", total: 30, deleted_at: "2026-11-02T00:00:00Z" }),
        inv({ id: "ok", total: 40, invoice_date: "2026-11-02" }),
      ],
      payments: [],
      creditNotes: [],
    });
    expect(s.closingBalance).toBe(40);
  });

  it("shows webhook payments that have no payment record so the statement still reconciles", () => {
    const s = buildCustomerStatement({
      ...base,
      invoices: [
        inv({ id: "1", total: 500, invoice_date: "2026-11-03", amount_paid: 500, balance_due: 0, status: "paid", paid_at: "2026-11-10T14:00:00Z" }),
      ],
      payments: [],
      creditNotes: [],
    });
    const online = s.lines.find((l) => l.kind === "online_payment")!;
    expect(online.credit).toBe(500);
    expect(online.date).toBe("2026-11-10");
    expect(s.closingBalance).toBe(0);
    expect(s.reconciles).toBe(true);
  });

  it("does not double count credit notes applied to an invoice", () => {
    const credit: StatementCreditNote = {
      id: "c1", credit_note_number: "CN-1", credit_note_date: "2026-11-08", total: 30, amount_applied: 30,
      balance_remaining: 0, currency: "NGN", status: "applied", invoice_id: "1",
    };
    const s = buildCustomerStatement({
      ...base,
      invoices: [inv({ id: "1", total: 100, invoice_date: "2026-11-02", due_date: "2026-11-20", amount_paid: 30, balance_due: 70 })],
      payments: [],
      creditNotes: [credit],
    });
    expect(s.lines.filter((l) => l.kind === "online_payment")).toHaveLength(0);
    expect(s.totalCredited).toBe(30);
    expect(s.closingBalance).toBe(70);
    expect(s.aging.d1_30).toBe(70);
    expect(s.reconciles).toBe(true);
  });

  it("keeps unapplied credits and on-account payments as a negative aging line", () => {
    const s = buildCustomerStatement({
      ...base,
      invoices: [inv({ id: "1", total: 100, invoice_date: "2026-11-02", due_date: "2026-12-02" })],
      payments: [{ id: "p", payment_date: "2026-11-15", amount: 150, invoice_id: null }],
      creditNotes: [],
    });
    expect(s.closingBalance).toBe(-50);
    expect(s.aging.unapplied).toBe(-50);
    expect(s.aging.total).toBe(-50);
    expect(s.openItems).toHaveLength(0);
  });

  it("splits statements by currency and reports the other currencies", () => {
    const s = buildCustomerStatement({
      ...base,
      customerCurrency: "USD",
      invoices: [
        inv({ id: "n", total: 1000, currency: "NGN", invoice_date: "2026-11-02" }),
        inv({ id: "u", total: 20, currency: "USD", invoice_date: "2026-11-02" }),
      ],
      payments: [{ id: "p", payment_date: "2026-11-03", amount: 5, invoice_id: "u" }],
      creditNotes: [],
    });
    expect(s.currency).toBe("USD");
    expect(s.closingBalance).toBe(15);
    expect(s.otherCurrencies).toEqual(["NGN"]);
    expect(s.warnings.some((w) => w.includes("NGN"))).toBe(true);
  });

  it("ignores transactions after the end date and flags a mismatch only for current statements", () => {
    const invoices = [inv({ id: "1", total: 100, invoice_date: "2026-12-05", due_date: "2026-12-30" })];
    const past = buildCustomerStatement({ ...base, today: "2026-12-10", invoices, payments: [], creditNotes: [] });
    expect(past.closingBalance).toBe(0);
    expect(past.reconciles).toBe(true);
  });

  it("flags a statement that does not agree with invoice balances", () => {
    const s = buildCustomerStatement({
      ...base,
      invoices: [inv({ id: "1", total: 100, invoice_date: "2026-11-02", balance_due: 60 })],
      payments: [],
      creditNotes: [],
    });
    expect(s.reconciles).toBe(false);
    expect(s.warnings[0]).toMatch(/differs from the invoice records/);
  });

  it("ages into the 90+ bucket", () => {
    const s = buildCustomerStatement({
      ...base,
      invoices: [inv({ id: "1", total: 10, invoice_date: "2026-07-01", due_date: "2026-07-31" })],
      payments: [],
      creditNotes: [],
    });
    expect(s.aging.d90_plus).toBe(10);
    expect(s.openingBalance).toBe(10);
    expect(s.lines).toHaveLength(1);
  });
});

import { presetRange } from "@/lib/sales/statementPeriods";
describe("presetRange", () => {
  const today = new Date(2026, 11, 1); // 1 Dec 2026
  it.each([
    ["this_month", "2026-12-01", "2026-12-01"],
    ["last_month", "2026-11-01", "2026-11-30"],
    ["this_quarter", "2026-10-01", "2026-12-01"],
    ["ytd", "2026-01-01", "2026-12-01"],
    ["last_90", "2026-09-03", "2026-12-01"],
  ] as const)("%s", (preset, start, end) => {
    expect(presetRange(preset, today)).toEqual({ start, end });
  });
});
