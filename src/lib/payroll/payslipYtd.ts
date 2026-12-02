/**
 * Year-to-date figures for payslips, line by line.
 *
 * Pay stubs store only a few YTD totals (gross, pension, NHF, tax), so the
 * earnings YTD per line (basic, allowances, incentive, overtime, bonus) is
 * summed from the employee's stubs in the same calendar year up to and
 * including this pay period. Deduction YTDs are summed the same way so every
 * YTD figure on the slip comes from one consistent source.
 */
import { supabase } from '@/integrations/supabase/client';
import { payslipDetailFromStub, type PayslipStructureLine } from '@/lib/payroll/payslipLines';
import { splitByStructure, STANDARD_NG_STRUCTURE } from '@/lib/payroll/payStructure';

export interface PayslipYtd {
  regularEarnings: number;
  overtimeEarnings: number;
  vacationPay: number;
  bonus: number;
  commission: number;
  otherEarnings: number;
  grossPay: number;
  cppContribution: number;
  eiPremium: number;
  federalTax: number;
  provincialTax: number;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  employerPension: number;
  employerSocial: number;
  advanceOvertime: number;
  advanceOtherEarnings: number;
  advanceRecovery: number;
  /** Structure lines by key; stubs without a stored breakdown use the standard 100/50/30/20 split. */
  structure: Record<string, PayslipStructureLine>;
  /** Ad hoc earnings by label. */
  adHoc: Record<string, number>;
  /** Other deductions by label. */
  deductionDetails: Record<string, number>;
}

/** The pay_stubs columns needed (snake_case, as stored). */
export interface YtdStubRow {
  regular_earnings?: number | null;
  overtime_earnings?: number | null;
  vacation_pay?: number | null;
  bonus?: number | null;
  commission?: number | null;
  other_earnings?: number | null;
  gross_pay?: number | null;
  cpp_contribution?: number | null;
  ei_premium?: number | null;
  federal_tax?: number | null;
  provincial_tax?: number | null;
  other_deductions?: number | null;
  total_deductions?: number | null;
  net_pay?: number | null;
  cpp_employer?: number | null;
  ei_employer?: number | null;
  advance_overtime?: number | null;
  advance_other_earnings?: number | null;
  advance_recovery?: number | null;
  earnings_breakdown?: unknown;
  ad_hoc_earnings?: unknown;
  deduction_details?: unknown;
}

export const YTD_STUB_COLUMNS =
  'regular_earnings, overtime_earnings, vacation_pay, bonus, commission, other_earnings, gross_pay, cpp_contribution, ei_premium, federal_tax, provincial_tax, other_deductions, total_deductions, net_pay, cpp_employer, ei_employer';

const n = (v: number | null | undefined) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function sumPayslipYtd(rows: YtdStubRow[]): PayslipYtd {
  const t: PayslipYtd = {
    regularEarnings: 0, overtimeEarnings: 0, vacationPay: 0, bonus: 0, commission: 0, otherEarnings: 0, grossPay: 0,
    cppContribution: 0, eiPremium: 0, federalTax: 0, provincialTax: 0, otherDeductions: 0, totalDeductions: 0, netPay: 0,
    employerPension: 0, employerSocial: 0, advanceOvertime: 0, advanceOtherEarnings: 0, advanceRecovery: 0,
    structure: {}, adHoc: {}, deductionDetails: {},
  };
  const add = (map: Record<string, number>, k: string, v: number) => { map[k] = r2((map[k] ?? 0) + v); };
  for (const s of rows) {
    t.regularEarnings += n(s.regular_earnings);
    t.overtimeEarnings += n(s.overtime_earnings);
    t.vacationPay += n(s.vacation_pay);
    t.bonus += n(s.bonus);
    t.commission += n(s.commission);
    t.otherEarnings += n(s.other_earnings);
    t.grossPay += n(s.gross_pay);
    t.cppContribution += n(s.cpp_contribution);
    t.eiPremium += n(s.ei_premium);
    t.federalTax += n(s.federal_tax);
    t.provincialTax += n(s.provincial_tax);
    t.otherDeductions += n(s.other_deductions);
    t.totalDeductions += n(s.total_deductions);
    t.netPay += n(s.net_pay);
    t.employerPension += n(s.cpp_employer);
    t.employerSocial += n(s.ei_employer);
    t.advanceOvertime += n(s.advance_overtime);
    t.advanceOtherEarnings += n(s.advance_other_earnings);
    t.advanceRecovery += n(s.advance_recovery);
    const detail = payslipDetailFromStub(s);
    const lines = detail.earningsBreakdown ?? splitByStructure(n(s.regular_earnings), STANDARD_NG_STRUCTURE).lines;
    for (const l of lines) {
      const prev = t.structure[l.key];
      t.structure[l.key] = { key: l.key, label: l.label, pctOfBasic: l.pctOfBasic, amount: r2((prev?.amount ?? 0) + l.amount) };
    }
    for (const e of detail.adHocEarnings ?? []) add(t.adHoc, e.label, e.amount);
    for (const d of detail.deductionDetails ?? []) add(t.deductionDetails, d.label, d.amount);
  }
  for (const k of Object.keys(t) as (keyof PayslipYtd)[]) {
    const v = t[k];
    if (typeof v === 'number') (t as unknown as Record<string, number>)[k] = r2(v);
  }
  return t;
}

/**
 * Stubs that count towards YTD for a slip ending on `payPeriodEnd`: same calendar year,
 * period ending on or before it, run not cancelled.
 */
export function ytdRowsFor<T extends { pay_period_end?: string | null; status?: string | null }>(
  rows: T[],
  payPeriodEnd: string,
): T[] {
  const year = payPeriodEnd.slice(0, 4);
  return rows.filter((r) => {
    const end = r.pay_period_end || '';
    return end.slice(0, 4) === year && end <= payPeriodEnd && r.status !== 'cancelled';
  });
}

/** Copy YTD onto a payslip's data so every renderer shows the same numbers. */
export function applyPayslipYtd<T extends object>(data: T, ytd: PayslipYtd | undefined): T {
  if (!ytd) return data;
  return {
    ...data,
    ytdEarnings: {
      regularEarnings: ytd.regularEarnings,
      overtimeEarnings: ytd.overtimeEarnings,
      vacationPay: ytd.vacationPay,
      bonus: ytd.bonus,
      commission: ytd.commission,
      otherEarnings: ytd.otherEarnings,
      advanceOvertime: ytd.advanceOvertime,
      advanceOtherEarnings: ytd.advanceOtherEarnings,
      structure: ytd.structure,
      adHoc: ytd.adHoc,
    },
    ytdDeductionDetails: ytd.deductionDetails,
    ytdGross: ytd.grossPay,
    ytdCpp: ytd.cppContribution,
    ytdEi: ytd.eiPremium,
    ytdFederalTax: ytd.federalTax,
    ytdProvincialTax: ytd.provincialTax,
    ytdOtherDeductions: ytd.otherDeductions,
    ytdTotalDeductions: ytd.totalDeductions,
    ytdNetPay: ytd.netPay,
    ytdEmployerPension: ytd.employerPension,
    ytdEmployerSocial: ytd.employerSocial,
    ytdAdvanceRecovery: ytd.advanceRecovery,
  };
}

/**
 * Load YTD for several employees at once (e.g. a whole pay run). Returns an empty map on
 * error so slips still render with the stored YTD totals.
 */
export async function fetchPayslipYtd(
  employeeIds: string[],
  organizationId: string,
  payPeriodEnd: string,
): Promise<Map<string, PayslipYtd>> {
  const out = new Map<string, PayslipYtd>();
  if (!employeeIds.length || !organizationId || !payPeriodEnd) return out;
  const year = payPeriodEnd.slice(0, 4);
  const { data, error } = await supabase
    .from('pay_stubs')
    .select(`*, pay_runs!inner(pay_period_end, organization_id, status)`)
    .in('employee_id', employeeIds)
    .eq('pay_runs.organization_id', organizationId)
    .gte('pay_runs.pay_period_end', `${year}-01-01`)
    .lte('pay_runs.pay_period_end', payPeriodEnd);
  if (error || !data) return out;
  const byEmployee = new Map<string, YtdStubRow[]>();
  for (const row of data as unknown as Array<YtdStubRow & { employee_id: string; pay_runs: { status?: string } | null }>) {
    if (row.pay_runs?.status === 'cancelled') continue;
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push(row);
    byEmployee.set(row.employee_id, list);
  }
  byEmployee.forEach((rows, id) => out.set(id, sumPayslipYtd(rows)));
  return out;
}

// ── Amount in words (naira and kobo) ─────────────────────────────────────────

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const SCALES = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];

function underThousand(v: number): string {
  const h = Math.floor(v / 100);
  const rest = v % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (rest) {
    const words = rest < 20 ? ONES[rest] : TENS[Math.floor(rest / 10)] + (rest % 10 ? `-${ONES[rest % 10]}` : '');
    parts.push(h ? `and ${words}` : words);
  }
  return parts.join(' ');
}

export function wholeNumberInWords(value: number): string {
  let v = Math.floor(Math.abs(value));
  if (v === 0) return 'Zero';
  const groups: string[] = [];
  let scale = 0;
  while (v > 0 && scale < SCALES.length) {
    const chunk = v % 1000;
    if (chunk) groups.unshift(`${underThousand(chunk)}${SCALES[scale] ? ` ${SCALES[scale]}` : ''}`);
    v = Math.floor(v / 1000);
    scale++;
  }
  // British style: "One Thousand and Five" when the last group is under 100.
  const last = Math.floor(Math.abs(value)) % 1000;
  if (groups.length > 1 && last > 0 && last < 100) {
    groups[groups.length - 1] = `and ${groups[groups.length - 1]}`;
  }
  return groups.join(groups.length > 1 ? ', ' : '').replace(/, and /g, ' and ');
}

/** "Seventy-Eight Thousand, One Hundred and Ninety-One Naira, Twenty-Five Kobo Only". */
export function nairaInWords(amount: number): string {
  const rounded = Math.round(Math.abs(amount) * 100);
  const naira = Math.floor(rounded / 100);
  const kobo = rounded % 100;
  const main = `${wholeNumberInWords(naira)} Naira`;
  return `${amount < 0 ? 'Minus ' : ''}${kobo ? `${main}, ${wholeNumberInWords(kobo)} Kobo` : main} Only`;
}
