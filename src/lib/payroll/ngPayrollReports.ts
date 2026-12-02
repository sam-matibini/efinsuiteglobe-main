/**
 * Nigerian payroll reports, grouped by who receives them:
 *
 *   SIRS        State Internal Revenue Service — PAYE (Nigeria Tax Act 2025,
 *               Nigeria Tax Administration Act 2025)
 *   PenCom      National Pension Commission / PFAs — Pension Reform Act 2014
 *   Accountant  External accountant / auditor — payroll journal, register,
 *               statutory accruals, staff-cost note (IFRS / IFRS for SMEs)
 *   Management  Cost trends, departments, variances, ad hoc pay, headcount
 *
 * Every report is built from pay slips (pay_stubs) and employees only, as plain
 * tables, so the same output drives the on-screen preview, Excel and PDF.
 *
 * Nigerian pay-stub columns (see nigeriaPayStub.ts):
 *   cpp_contribution = pension employee 8%    cpp_employer = pension employer 10%
 *   ei_premium       = NHF 2.5% of basic      ei_employer  = NSITF 1% (employer)
 *   federal_tax      = PAYE                   commission   = incentive
 */
import { splitNigeriaRegular } from './nigeriaEarnings';
import { stateIrsName } from './ngStatutorySchedules';
import { buildComplianceCalendar } from './complianceCalendar';
import { NIGERIA_COMPLIANCE_CALENDAR } from '@/data/payrollLocalization';

// ── Inputs ───────────────────────────────────────────────────────────────────

export interface NgReportEmployee {
  id: string;
  employee_number?: string | null;
  first_name: string;
  last_name: string;
  province?: string | null;
  department?: string | null;
  job_title?: string | null;
  hire_date?: string | null;
  termination_date?: string | null;
  status?: string | null;
  nin?: string | null;
  statutory_profile?: Record<string, unknown> | null;
}

export interface NgReportStub {
  employee_id: string;
  pay_period_start: string;
  pay_period_end: string;
  pay_date?: string | null;
  run_status?: string | null;
  regular_earnings?: number | null;
  overtime_earnings?: number | null;
  vacation_pay?: number | null;
  bonus?: number | null;
  commission?: number | null;
  other_earnings?: number | null;
  gross_pay: number;
  cpp_contribution?: number | null;
  cpp_employer?: number | null;
  ei_premium?: number | null;
  ei_employer?: number | null;
  federal_tax?: number | null;
  provincial_tax?: number | null;
  other_deductions?: number | null;
  total_deductions?: number | null;
  advance_overtime?: number | null;
  advance_other_earnings?: number | null;
  advance_recovery?: number | null;
  /** Regular pay split over the structure (pay_structure migration). */
  earnings_breakdown?: unknown;
  ad_hoc_earnings?: unknown;
  deduction_details?: unknown;
  net_pay: number;
}

export interface NgReportPeriod {
  /** Inclusive, yyyy-mm-dd, matched against pay_period_end. */
  from: string;
  to: string;
}

export interface NgReportContext {
  organization: { name: string; tin?: string | null; address?: string | null };
  employees: NgReportEmployee[];
  /** Stubs for the period — and the month before it, for variance reports. */
  stubs: NgReportStub[];
  period: NgReportPeriod;
}

// ── Outputs ──────────────────────────────────────────────────────────────────

export type NgColumnType = 'text' | 'money' | 'number' | 'date' | 'percent';
export interface NgColumn { key: string; label: string; type?: NgColumnType }
export type NgCell = string | number | null;
export interface NgTable {
  title?: string;
  columns: NgColumn[];
  rows: Record<string, NgCell>[];
  totals?: Record<string, NgCell>;
}

export type NgReportGroup = 'sirs' | 'pencom' | 'accountant' | 'management';
export type NgPeriodKind = 'month' | 'year' | 'range';

export interface NgReport {
  id: string;
  group: NgReportGroup;
  title: string;
  authority: string;
  legalBasis: string;
  dueNote?: string;
  periodLabel: string;
  tables: NgTable[];
  notes: string[];
  warnings: string[];
}

export interface NgBuildResult { tables: NgTable[]; notes: string[]; warnings: string[] }

export interface NgReportDef {
  id: string;
  group: NgReportGroup;
  title: string;
  description: string;
  periodKind: NgPeriodKind;
  authority: string;
  legalBasis: string;
  dueNote?: string;
  build: (ctx: NgReportContext) => NgBuildResult;
}

export const NG_REPORT_GROUPS: { id: NgReportGroup; label: string; description: string }[] = [
  { id: 'sirs', label: 'State Internal Revenue Service (SIRS)', description: 'PAYE schedules, annual employer return and tax deduction cards for each State IRS.' },
  { id: 'pencom', label: 'National Pension Commission (PenCom)', description: 'Pension contribution schedules by PFA, annual statements and group life cover.' },
  { id: 'accountant', label: "External Accountant's Reporting", description: 'Payroll journal, register, statutory accruals and the staff-cost note for the financial statements.' },
  { id: 'management', label: 'Management', description: 'Cost of employment trends, departments, month-on-month variances, ad hoc pay and headcount.' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

const n = (v: unknown) => Number(v) || 0;
export const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RENT_RELIEF_CAP = 500_000;

export function monthName(ym: string): string {
  return `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
}

/** Months (yyyy-mm) from `from` to `to` inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function periodLabelFor(kind: NgPeriodKind, p: NgReportPeriod): string {
  if (kind === 'month') return monthName(p.to.slice(0, 7));
  if (kind === 'year' && p.from.slice(5) === '01-01' && p.to.slice(5) === '12-31' && p.from.slice(0, 4) === p.to.slice(0, 4)) {
    return `Year ended 31 December ${p.to.slice(0, 4)}`;
  }
  return `${monthName(p.from.slice(0, 7))} to ${monthName(p.to.slice(0, 7))}`;
}

const inPeriod = (s: NgReportStub, p: NgReportPeriod) => s.pay_period_end >= p.from && s.pay_period_end <= p.to;
const monthOf = (s: NgReportStub) => s.pay_period_end.slice(0, 7);

function profile(e?: NgReportEmployee) {
  const p = (e?.statutory_profile ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => {
    const x = Number(String(v ?? '').replace(/[₦,\s]/g, ''));
    return Number.isFinite(x) && x > 0 ? x : 0;
  };
  return {
    tin: str(p.tax_id),
    rsaPin: str(p.rsa_number),
    pfa: str(p.pension_fund_administrator),
    nhfNumber: str(p.nhf_number),
    annualRent: num(p.annual_rent),
    lifeAssurance: num(p.life_assurance_premium),
  };
}

const fullName = (e?: NgReportEmployee, id?: string) => (e ? `${e.last_name}, ${e.first_name}` : `Unknown (${id})`);

/**
 * Basic / housing / transport / utility for a slip. Uses the structure stored on the stub;
 * any line beyond the four standard ones is reported under utility/other. Older stubs use
 * the standard 100/50/30/20 split.
 */
export function stubRegularParts(s: NgReportStub) {
  const stored = Array.isArray(s.earnings_breakdown) ? (s.earnings_breakdown as Array<{ key?: string; amount?: number; pensionable?: boolean }>) : [];
  if (!stored.length) return splitNigeriaRegular(n(s.regular_earnings));
  const amt = (k: string) => r2(stored.filter((l) => l.key === k).reduce((sum, l) => sum + n(l.amount), 0));
  const total = r2(stored.reduce((sum, l) => sum + n(l.amount), 0));
  const basic = amt('basic');
  const housing = amt('housing');
  const transport = amt('transport');
  const pensionable = r2(Math.max(basic + housing + transport, stored.filter((l) => l.pensionable).reduce((sum, l) => sum + n(l.amount), 0)));
  return { basic, housing, transport, utility: r2(total - basic - housing - transport), pensionable, total };
}

/** Per-slip figures in report terms. */
function slip(s: NgReportStub) {
  const parts = stubRegularParts(s);
  const incentive = n(s.commission);
  const overtime = n(s.overtime_earnings);
  const bonus = n(s.bonus);
  const other = n(s.other_earnings) + n(s.vacation_pay);
  return {
    basic: parts.basic,
    housing: parts.housing,
    transport: parts.transport,
    utility: parts.utility,
    regular: parts.total,
    pensionable: parts.pensionable,
    incentive,
    overtime,
    bonus,
    other,
    adHoc: incentive + overtime + bonus + other,
    gross: n(s.gross_pay),
    pensionEE: n(s.cpp_contribution),
    pensionER: n(s.cpp_employer),
    nhf: n(s.ei_premium),
    nsitf: n(s.ei_employer),
    paye: n(s.federal_tax) + n(s.provincial_tax),
    otherDed: n(s.other_deductions),
    totalDed: n(s.total_deductions),
    advanceRecovery: n(s.advance_recovery),
    advanceEarnings: n(s.advance_overtime) + n(s.advance_other_earnings),
    net: n(s.net_pay),
  };
}
type Slip = ReturnType<typeof slip>;

function addSlips(a: Slip, b: Slip): Slip {
  const out = { ...a };
  (Object.keys(b) as (keyof Slip)[]).forEach((k) => (out[k] = a[k] + b[k]));
  return out;
}
const ZERO: Slip = slip({ employee_id: '', pay_period_start: '', pay_period_end: '', gross_pay: 0, net_pay: 0 });

function sumRows(rows: Record<string, NgCell>[], keys: string[], label: Record<string, NgCell> = {}): Record<string, NgCell> {
  const t: Record<string, NgCell> = { ...label };
  for (const k of keys) t[k] = r2(rows.reduce((s, r) => s + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0));
  return t;
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) m.set(key(it), [...(m.get(key(it)) ?? []), it]);
  return m;
}

/** Monthly rent relief and life-assurance relief (NTA 2025). */
function monthlyReliefs(e?: NgReportEmployee) {
  const p = profile(e);
  return {
    rent: Math.min(p.annualRent * 0.2, RENT_RELIEF_CAP) / 12,
    life: p.lifeAssurance / 12,
  };
}

function baseWarnings(ctx: NgReportContext, stubs: NgReportStub[]): string[] {
  const w: string[] = [];
  const unpaid = new Set(stubs.filter((s) => s.run_status && s.run_status !== 'paid').map((s) => monthOf(s)));
  if (unpaid.size) {
    w.push(`Includes pay runs not yet marked as paid (${[...unpaid].sort().map(monthName).join(', ')}). Remittance deadlines run from the salary payment date.`);
  }
  if (!stubs.length) w.push('No processed pay runs in this period.');
  return w;
}

function employeesIn(ctx: NgReportContext, stubs: NgReportStub[]) {
  const map = new Map(ctx.employees.map((e) => [e.id, e]));
  return { get: (id: string) => map.get(id), ids: [...new Set(stubs.map((s) => s.employee_id))] };
}

const sortByName = (a: { name?: NgCell }, b: { name?: NgCell }) => String(a.name).localeCompare(String(b.name));

// ── SIRS ─────────────────────────────────────────────────────────────────────

const PAYE_BASIS = 'Nigeria Tax Act 2025 (PAYE on emoluments); Nigeria Tax Administration Act 2025, s.14 (employer deducts, remits and files returns)';

function sirsMonthlySchedule(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const warnings = baseWarnings(ctx, stubs);
  const cols: NgColumn[] = [
    { key: 'no', label: 'Emp. no.' }, { key: 'name', label: 'Employee' }, { key: 'tin', label: 'Tax ID (TIN)' },
    { key: 'gross', label: 'Gross emoluments', type: 'money' }, { key: 'pension', label: 'Pension (8%)', type: 'money' },
    { key: 'nhf', label: 'NHF', type: 'money' }, { key: 'rent', label: 'Rent relief', type: 'money' },
    { key: 'life', label: 'Life assurance', type: 'money' }, { key: 'chargeable', label: 'Chargeable income', type: 'money' },
    { key: 'paye', label: 'PAYE deducted', type: 'money' },
  ];
  const rows = [...groupBy(stubs, (s) => s.employee_id).entries()].map(([id, ss]) => {
    const e = emp.get(id);
    const t = ss.map(slip).reduce(addSlips, ZERO);
    const rel = monthlyReliefs(e);
    const months = new Set(ss.map(monthOf)).size;
    const rent = rel.rent * months;
    const life = rel.life * months;
    return {
      state: str(e?.province).toUpperCase(), no: str(e?.employee_number), name: fullName(e, id), tin: profile(e).tin || '-',
      gross: r2(t.gross), pension: r2(t.pensionEE), nhf: r2(t.nhf), rent: r2(rent), life: r2(life),
      chargeable: r2(Math.max(0, t.gross - t.pensionEE - t.nhf - rent - life)), paye: r2(t.paye),
    };
  });
  const missingTin = rows.filter((r) => r.tin === '-').length;
  if (missingTin) warnings.push(`${missingTin} employee(s) have no Tax ID (TIN). State IRS schedules require it.`);
  const missingState = rows.filter((r) => !r.state).length;
  if (missingState) warnings.push(`${missingState} employee(s) have no state of residence; PAYE is due to the State IRS where the employee lives.`);
  const keys = ['gross', 'pension', 'nhf', 'rent', 'life', 'chargeable', 'paye'];
  const byState = groupBy(rows, (r) => r.state || '—');
  const summary: NgTable = {
    title: 'Summary by State IRS',
    columns: [{ key: 'authority', label: 'State Internal Revenue Service' }, { key: 'headcount', label: 'Employees', type: 'number' }, { key: 'gross', label: 'Gross emoluments', type: 'money' }, { key: 'paye', label: 'PAYE to remit', type: 'money' }],
    rows: [...byState.entries()].map(([st, rs]) => ({ authority: st === '—' ? 'State not set' : stateIrsName(st), headcount: rs.length, gross: r2(rs.reduce((s, r) => s + r.gross, 0)), paye: r2(rs.reduce((s, r) => s + r.paye, 0)) }))
      .sort((a, b) => String(a.authority).localeCompare(String(b.authority))),
  };
  summary.totals = sumRows(summary.rows, ['headcount', 'gross', 'paye'], { authority: 'Total' });
  const tables: NgTable[] = [summary];
  for (const [st, rs] of [...byState.entries()].sort()) {
    const sorted = rs.sort(sortByName);
    tables.push({ title: st === '—' ? 'State not set' : stateIrsName(st), columns: cols, rows: sorted, totals: sumRows(sorted, keys, { name: 'Total' }) });
  }
  return {
    tables,
    notes: [
      'Remit PAYE to the State IRS of each employee’s state of residence by the 10th day of the month after salaries are paid.',
      'Chargeable income shown is gross less the month’s reliefs (pension, NHF, rent relief, life assurance). PAYE is computed on annualised income using the 0%-25% bands, so it is not a flat rate on this figure.',
      'Rent relief (20% of annual rent, max ₦500,000) needs the employee’s tenancy agreement or receipts.',
    ],
    warnings,
  };
}

function sirsAnnualReturn(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const warnings = baseWarnings(ctx, stubs);
  const cols: NgColumn[] = [
    { key: 'no', label: 'Emp. no.' }, { key: 'name', label: 'Employee' }, { key: 'tin', label: 'TIN' }, { key: 'nin', label: 'NIN' },
    { key: 'designation', label: 'Designation' }, { key: 'months', label: 'Months', type: 'number' },
    { key: 'gross', label: 'Gross emoluments', type: 'money' }, { key: 'pension', label: 'Pension', type: 'money' },
    { key: 'nhf', label: 'NHF', type: 'money' }, { key: 'rent', label: 'Rent relief', type: 'money' }, { key: 'life', label: 'Life assurance', type: 'money' },
    { key: 'chargeable', label: 'Chargeable income', type: 'money' }, { key: 'paye', label: 'Tax deducted', type: 'money' },
    { key: 'net', label: 'Net emoluments', type: 'money' },
  ];
  const rows = [...groupBy(stubs, (s) => s.employee_id).entries()].map(([id, ss]) => {
    const e = emp.get(id);
    const t = ss.map(slip).reduce(addSlips, ZERO);
    const months = new Set(ss.map(monthOf)).size;
    const rel = monthlyReliefs(e);
    const rent = rel.rent * months;
    const life = rel.life * months;
    return {
      state: str(e?.province).toUpperCase(), no: str(e?.employee_number), name: fullName(e, id), tin: profile(e).tin || '-', nin: str(e?.nin) || '-',
      designation: str(e?.job_title) || '-', months,
      gross: r2(t.gross), pension: r2(t.pensionEE), nhf: r2(t.nhf), rent: r2(rent), life: r2(life),
      chargeable: r2(Math.max(0, t.gross - t.pensionEE - t.nhf - rent - life)), paye: r2(t.paye), net: r2(t.net),
    };
  });
  const keys = ['gross', 'pension', 'nhf', 'rent', 'life', 'chargeable', 'paye', 'net'];
  const tables: NgTable[] = [];
  for (const [st, rs] of [...groupBy(rows, (r) => r.state || '—').entries()].sort()) {
    const sorted = rs.sort(sortByName);
    tables.push({ title: st === '—' ? 'State not set' : stateIrsName(st), columns: cols, rows: sorted, totals: sumRows(sorted, keys, { name: 'Total' }) });
  }
  const noTin = rows.filter((r) => r.tin === '-').length;
  if (noTin) warnings.push(`${noTin} employee(s) have no TIN.`);
  return {
    tables,
    notes: [
      'File with each State IRS by 31 January following the year (Nigeria Tax Administration Act 2025, s.14): gross emoluments, deductions and net emoluments for every employee, with tax deducted and remitted.',
      'Attach evidence of monthly PAYE remittances and, where rent relief was granted, the employees’ rent declarations.',
    ],
    warnings,
  };
}

function sirsTaxCards(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const months = monthsBetween(ctx.period.from, ctx.period.to);
  const cols: NgColumn[] = [
    { key: 'month', label: 'Month' }, { key: 'gross', label: 'Gross', type: 'money' }, { key: 'pension', label: 'Pension', type: 'money' },
    { key: 'nhf', label: 'NHF', type: 'money' }, { key: 'paye', label: 'PAYE', type: 'money' }, { key: 'cumGross', label: 'Cumulative gross', type: 'money' },
    { key: 'cumPaye', label: 'Cumulative PAYE', type: 'money' }, { key: 'net', label: 'Net pay', type: 'money' },
  ];
  const tables: NgTable[] = [];
  const ids = emp.ids.sort((a, b) => fullName(emp.get(a), a).localeCompare(fullName(emp.get(b), b)));
  for (const id of ids) {
    const e = emp.get(id);
    let cumGross = 0;
    let cumPaye = 0;
    const rows = months.map((m) => {
      const t = stubs.filter((s) => s.employee_id === id && monthOf(s) === m).map(slip).reduce(addSlips, ZERO);
      cumGross += t.gross;
      cumPaye += t.paye;
      return { month: monthName(m), gross: r2(t.gross), pension: r2(t.pensionEE), nhf: r2(t.nhf), paye: r2(t.paye), cumGross: r2(cumGross), cumPaye: r2(cumPaye), net: r2(t.net) };
    });
    const p = profile(e);
    tables.push({
      title: `${fullName(e, id)}  |  Emp. no. ${str(e?.employee_number) || '-'}  |  TIN ${p.tin || '-'}  |  ${stateIrsName(e?.province)}`,
      columns: cols,
      rows,
      totals: { month: 'Total', ...sumRows(rows, ['gross', 'pension', 'nhf', 'paye', 'net']), cumGross: r2(cumGross), cumPaye: r2(cumPaye) },
    });
  }
  return { tables, notes: ['Give each employee their tax deduction card with the annual return; it supports their own annual return under the Nigeria Tax Administration Act 2025.'], warnings: baseWarnings(ctx, stubs) };
}

function sirsPayeByState(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const months = monthsBetween(ctx.period.from, ctx.period.to);
  const cols: NgColumn[] = [{ key: 'authority', label: 'State IRS' }, ...months.map((m) => ({ key: m, label: MONTHS[Number(m.slice(5)) - 1], type: 'money' as const })), { key: 'total', label: 'Total', type: 'money' }];
  const byState = groupBy(stubs, (s) => str(emp.get(s.employee_id)?.province).toUpperCase() || '—');
  const rows = [...byState.entries()].map(([st, ss]) => {
    const row: Record<string, NgCell> = { authority: st === '—' ? 'State not set' : stateIrsName(st) };
    let total = 0;
    for (const m of months) {
      const v = r2(ss.filter((s) => monthOf(s) === m).reduce((a, s) => a + slip(s).paye, 0));
      row[m] = v;
      total += v;
    }
    row.total = r2(total);
    return row;
  }).sort((a, b) => String(a.authority).localeCompare(String(b.authority)));
  return {
    tables: [{ title: 'PAYE deducted by State IRS and month', columns: cols, rows, totals: sumRows(rows, [...months, 'total'], { authority: 'Total' }) }],
    notes: ['Agree each month to the State IRS remittance receipts. Differences point to late, missing or misdirected remittances.'],
    warnings: baseWarnings(ctx, stubs),
  };
}

// ── PenCom ───────────────────────────────────────────────────────────────────

const PENSION_BASIS = 'Pension Reform Act 2014: s.4(1) contributions (employee 8%, employer 10% of monthly emoluments = basic + housing + transport at minimum); s.11 remittance to the PFC within 7 working days of paying salaries; s.4(5) group life insurance';

function pencomMonthlySchedule(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const warnings = baseWarnings(ctx, stubs);
  const rows = [...groupBy(stubs, (s) => s.employee_id).entries()].map(([id, ss]) => {
    const e = emp.get(id);
    const t = ss.map(slip).reduce(addSlips, ZERO);
    const p = profile(e);
    return {
      pfa: p.pfa || 'PFA not set', no: str(e?.employee_number), name: fullName(e, id), rsaPin: p.rsaPin || '-',
      pensionable: r2(t.pensionable), ee: r2(t.pensionEE), er: r2(t.pensionER), total: r2(t.pensionEE + t.pensionER),
    };
  }).filter((r) => r.total > 0 || r.pensionable > 0);
  const noPin = rows.filter((r) => r.rsaPin === '-').length;
  if (noPin) warnings.push(`${noPin} employee(s) have no RSA PIN. PFAs cannot credit contributions without it.`);
  const noPfa = rows.filter((r) => r.pfa === 'PFA not set').length;
  if (noPfa) warnings.push(`${noPfa} employee(s) have no Pension Fund Administrator.`);
  const zero = rows.filter((r) => r.total === 0).length;
  if (zero) warnings.push(`${zero} employee(s) have pensionable pay but no contribution (marked pension-exempt). Confirm the exemption is valid.`);
  const cols: NgColumn[] = [
    { key: 'no', label: 'Emp. no.' }, { key: 'name', label: 'Employee' }, { key: 'rsaPin', label: 'RSA PIN' },
    { key: 'pensionable', label: 'Basic + housing + transport', type: 'money' }, { key: 'ee', label: 'Employee 8%', type: 'money' },
    { key: 'er', label: 'Employer 10%', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
  ];
  const byPfa = groupBy(rows, (r) => r.pfa);
  const summary: NgTable = {
    title: 'Remittance summary by PFA',
    columns: [{ key: 'pfa', label: 'Pension Fund Administrator' }, { key: 'headcount', label: 'Employees', type: 'number' }, { key: 'ee', label: 'Employee', type: 'money' }, { key: 'er', label: 'Employer', type: 'money' }, { key: 'total', label: 'Total to remit', type: 'money' }],
    rows: [...byPfa.entries()].map(([pfa, rs]) => ({ pfa, headcount: rs.length, ee: r2(rs.reduce((s, r) => s + r.ee, 0)), er: r2(rs.reduce((s, r) => s + r.er, 0)), total: r2(rs.reduce((s, r) => s + r.total, 0)) }))
      .sort((a, b) => String(a.pfa).localeCompare(String(b.pfa))),
  };
  summary.totals = sumRows(summary.rows, ['headcount', 'ee', 'er', 'total'], { pfa: 'Total' });
  const tables: NgTable[] = [summary];
  for (const [pfa, rs] of [...byPfa.entries()].sort()) {
    const sorted = rs.sort(sortByName);
    tables.push({ title: pfa, columns: cols, rows: sorted, totals: sumRows(sorted, ['pensionable', 'ee', 'er', 'total'], { name: 'Total' }) });
  }
  return {
    tables,
    notes: [
      'Pay the total to each PFA’s custodian (PFC) within 7 working days of paying salaries, and send this schedule to the PFA so each RSA is credited.',
      'Keep proof of remittance; PenCom checks it for the annual Certificate of Compliance.',
    ],
    warnings,
  };
}

function pencomAnnualStatement(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const months = monthsBetween(ctx.period.from, ctx.period.to);
  const cols: NgColumn[] = [
    { key: 'name', label: 'Employee' }, { key: 'rsaPin', label: 'RSA PIN' }, { key: 'pfa', label: 'PFA' },
    ...months.map((m) => ({ key: m, label: MONTHS[Number(m.slice(5)) - 1], type: 'money' as const })),
    { key: 'ee', label: 'Employee total', type: 'money' }, { key: 'er', label: 'Employer total', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
  ];
  const rows = emp.ids.map((id) => {
    const e = emp.get(id);
    const p = profile(e);
    const ss = stubs.filter((s) => s.employee_id === id);
    const row: Record<string, NgCell> = { name: fullName(e, id), rsaPin: p.rsaPin || '-', pfa: p.pfa || '-' };
    for (const m of months) row[m] = r2(ss.filter((s) => monthOf(s) === m).reduce((a, s) => a + slip(s).pensionEE + slip(s).pensionER, 0));
    const t = ss.map(slip).reduce(addSlips, ZERO);
    row.ee = r2(t.pensionEE);
    row.er = r2(t.pensionER);
    row.total = r2(t.pensionEE + t.pensionER);
    return row;
  }).sort(sortByName);
  return {
    tables: [{ title: 'Pension contributions (employee + employer) by month', columns: cols, rows, totals: sumRows(rows, [...months, 'ee', 'er', 'total'], { name: 'Total' }) }],
    notes: ['Reconcile each employee’s total to the PFA statement of their Retirement Savings Account; supports the PenCom Certificate of Compliance application.'],
    warnings: baseWarnings(ctx, stubs),
  };
}

function pencomGroupLife(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const lastMonth = stubs.map(monthOf).sort().pop() ?? ctx.period.to.slice(0, 7);
  const rows = emp.ids
    .map((id) => {
      const e = emp.get(id);
      const latest = stubs.filter((s) => s.employee_id === id).sort((a, b) => a.pay_period_end.localeCompare(b.pay_period_end)).pop()!;
      const monthly = slip(latest).regular;
      const annual = monthly * 12;
      return {
        no: str(e?.employee_number), name: fullName(e, id), designation: str(e?.job_title) || '-',
        active: monthOf(latest) === lastMonth ? 'Yes' : 'Left',
        monthly: r2(monthly), annual: r2(annual), cover: r2(annual * 3),
      };
    })
    .filter((r) => r.active === 'Yes')
    .sort(sortByName);
  return {
    tables: [{
      title: `Minimum group life cover for employees on the payroll in ${monthName(lastMonth)}`,
      columns: [
        { key: 'no', label: 'Emp. no.' }, { key: 'name', label: 'Employee' }, { key: 'designation', label: 'Designation' },
        { key: 'monthly', label: 'Monthly total emolument', type: 'money' }, { key: 'annual', label: 'Annual total emolument', type: 'money' },
        { key: 'cover', label: 'Minimum cover (3×)', type: 'money' },
      ],
      rows,
      totals: sumRows(rows, ['monthly', 'annual', 'cover'], { name: `Total (${rows.length} employees)` }),
    }],
    notes: [
      'Section 4(5) of the Pension Reform Act 2014 requires a Group Life Insurance Policy for every employee of at least three times annual total emolument. Send this schedule to your insurer at renewal and when staff join.',
      'Annual total emolument here is the latest monthly regular pay (basic + housing + transport + utility) × 12; ad hoc pay is excluded.',
    ],
    warnings: baseWarnings(ctx, stubs),
  };
}

// ── External accountant ─────────────────────────────────────────────────────

const ACCOUNTING_BASIS = 'IAS 19 / IFRS for SMEs Section 28 (employee benefits: short-term benefits and defined-contribution pensions); CAMA 2020 (financial statements); payroll records under NTAA 2025 and PRA 2014';

const JOURNAL_ACCOUNTS: { key: keyof Slip | 'pensionTotal'; account: string; side: 'Dr' | 'Cr' }[] = [
  { key: 'gross', account: 'Salaries and wages expense', side: 'Dr' },
  { key: 'pensionER', account: 'Employer pension contribution expense', side: 'Dr' },
  { key: 'nsitf', account: 'NSITF (employees’ compensation) expense', side: 'Dr' },
  { key: 'paye', account: 'PAYE payable (State IRS)', side: 'Cr' },
  { key: 'pensionTotal', account: 'Pension payable (employee + employer)', side: 'Cr' },
  { key: 'nhf', account: 'NHF payable (FMBN)', side: 'Cr' },
  { key: 'nsitf', account: 'NSITF payable', side: 'Cr' },
  { key: 'otherDed', account: 'Other payroll deductions payable', side: 'Cr' },
  { key: 'advanceRecovery', account: 'Staff advances (paid during the period, recovered)', side: 'Cr' },
  { key: 'net', account: 'Net salaries payable', side: 'Cr' },
];

function accountantJournal(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const months = monthsBetween(ctx.period.from, ctx.period.to).filter((m) => stubs.some((s) => monthOf(s) === m));
  const warnings = baseWarnings(ctx, stubs);
  const tables: NgTable[] = [];
  const all = stubs.map(slip).reduce(addSlips, ZERO);
  const journalFor = (t: Slip, title: string): NgTable => {
    const value = (k: keyof Slip | 'pensionTotal') => (k === 'pensionTotal' ? t.pensionEE + t.pensionER : t[k]);
    const rows = JOURNAL_ACCOUNTS.map((a) => ({
      account: a.account,
      debit: a.side === 'Dr' ? r2(value(a.key)) : null,
      credit: a.side === 'Cr' ? r2(value(a.key)) : null,
    })).filter((r) => (r.debit ?? 0) !== 0 || (r.credit ?? 0) !== 0);
    const dr = r2(rows.reduce((s, r) => s + (r.debit ?? 0), 0));
    const cr = r2(rows.reduce((s, r) => s + (r.credit ?? 0), 0));
    if (Math.abs(dr - cr) > 0.05) warnings.push(`${title}: debits ${dr.toFixed(2)} and credits ${cr.toFixed(2)} do not agree — check pay slip totals.`);
    return { title, columns: [{ key: 'account', label: 'Account' }, { key: 'debit', label: 'Debit', type: 'money' }, { key: 'credit', label: 'Credit', type: 'money' }], rows, totals: { account: 'Total', debit: dr, credit: cr } };
  };
  if (months.length > 1) tables.push(journalFor(all, `Summary journal, ${monthName(months[0])} to ${monthName(months[months.length - 1])}`));
  for (const m of months) tables.push(journalFor(stubs.filter((s) => monthOf(s) === m).map(slip).reduce(addSlips, ZERO), `Payroll journal, ${monthName(m)}`));
  return {
    tables,
    notes: ['Accrual at the payroll date. Remittances then debit the payables and credit bank. Map the account names to your chart of accounts.'],
    warnings,
  };
}

function accountantRegister(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const cols: NgColumn[] = [
    { key: 'no', label: 'Emp. no.' }, { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' },
    { key: 'basic', label: 'Basic', type: 'money' }, { key: 'housing', label: 'Housing', type: 'money' }, { key: 'transport', label: 'Transport', type: 'money' },
    { key: 'utility', label: 'Utility', type: 'money' }, { key: 'adHoc', label: 'Incentive/OT/bonus', type: 'money' }, { key: 'gross', label: 'Gross', type: 'money' },
    { key: 'pensionEE', label: 'Pension EE', type: 'money' }, { key: 'nhf', label: 'NHF', type: 'money' }, { key: 'paye', label: 'PAYE', type: 'money' },
    { key: 'otherDed', label: 'Other ded.', type: 'money' }, { key: 'advanceRecovery', label: 'Advances recovered', type: 'money' }, { key: 'net', label: 'Net pay', type: 'money' },
    { key: 'pensionER', label: 'Pension ER', type: 'money' }, { key: 'nsitf', label: 'NSITF', type: 'money' },
  ];
  const rows = emp.ids.map((id) => {
    const e = emp.get(id);
    const t = stubs.filter((s) => s.employee_id === id).map(slip).reduce(addSlips, ZERO);
    return {
      no: str(e?.employee_number), name: fullName(e, id), dept: str(e?.department) || '-',
      basic: r2(t.basic), housing: r2(t.housing), transport: r2(t.transport), utility: r2(t.utility), adHoc: r2(t.adHoc), gross: r2(t.gross),
      pensionEE: r2(t.pensionEE), nhf: r2(t.nhf), paye: r2(t.paye), otherDed: r2(t.otherDed), advanceRecovery: r2(t.advanceRecovery), net: r2(t.net), pensionER: r2(t.pensionER), nsitf: r2(t.nsitf),
    };
  }).sort(sortByName);
  const keys = cols.filter((c) => c.type === 'money').map((c) => c.key);
  return {
    tables: [{ title: 'Payroll register', columns: cols, rows, totals: sumRows(rows, keys, { name: `Total (${rows.length} employees)` }) }],
    notes: ['Gross = basic + housing + transport + utility + incentive/overtime/bonus (including advances paid during the period). Net = gross − pension (employee) − NHF − PAYE − other deductions − advances already paid.'],
    warnings: baseWarnings(ctx, stubs),
  };
}

function accountantAccruals(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const months = monthsBetween(ctx.period.from, ctx.period.to).filter((m) => stubs.some((s) => monthOf(s) === m));
  const rows = months.map((m) => {
    const ms = stubs.filter((s) => monthOf(s) === m);
    const t = ms.map(slip).reduce(addSlips, ZERO);
    const payDate = ms.map((s) => (s.pay_date || '').slice(0, 10)).filter(Boolean).sort().pop();
    const cal = buildComplianceCalendar(NIGERIA_COMPLIANCE_CALENDAR, { month: m, salaryPaymentDate: payDate, includeAnnual: false });
    const due = (id: string) => cal.find((c) => c.id === id)?.dueDate ?? null;
    return {
      month: monthName(m), payDate: payDate ?? '-',
      paye: r2(t.paye), payeDue: due('paye'),
      pension: r2(t.pensionEE + t.pensionER), pensionDue: due('pension'),
      nhf: r2(t.nhf), nhfDue: due('nhf'),
      nsitf: r2(t.nsitf), nsitfDue: due('nsitf'),
      total: r2(t.paye + t.pensionEE + t.pensionER + t.nhf + t.nsitf),
    };
  });
  const year = ctx.period.to.slice(0, 4);
  const yearGross = r2(stubs.filter((s) => s.pay_period_end.startsWith(year)).reduce((a, s) => a + n(s.gross_pay), 0));
  const headcount = new Set(stubs.filter((s) => s.pay_period_end.startsWith(year)).map((s) => s.employee_id)).size;
  return {
    tables: [
      {
        title: 'Monthly statutory liabilities and due dates',
        columns: [
          { key: 'month', label: 'Payroll month' }, { key: 'payDate', label: 'Salary paid', type: 'date' },
          { key: 'paye', label: 'PAYE', type: 'money' }, { key: 'payeDue', label: 'Due', type: 'date' },
          { key: 'pension', label: 'Pension (EE+ER)', type: 'money' }, { key: 'pensionDue', label: 'Due', type: 'date' },
          { key: 'nhf', label: 'NHF', type: 'money' }, { key: 'nhfDue', label: 'Due', type: 'date' },
          { key: 'nsitf', label: 'NSITF', type: 'money' }, { key: 'nsitfDue', label: 'Due', type: 'date' },
          { key: 'total', label: 'Total', type: 'money' },
        ],
        rows,
        totals: sumRows(rows, ['paye', 'pension', 'nhf', 'nsitf', 'total'], { month: 'Total' }),
      },
      {
        title: `Industrial Training Fund levy, ${year} (annual)`,
        columns: [{ key: 'item', label: 'Item' }, { key: 'amount', label: 'Amount', type: 'money' }],
        rows: [
          { item: `Annual payroll to date (${headcount} employees)`, amount: yearGross },
          { item: 'ITF levy at 1% (accrue if the company is liable)', amount: r2(yearGross * 0.01) },
        ],
      },
    ],
    notes: [
      'Unpaid amounts at the reporting date are payables in the statement of financial position; compare with remittance receipts to find anything outstanding.',
      'ITF levy: 1% of annual payroll, due by 1 April of the following year. Confirm with the ITF whether your headcount or turnover makes the company liable before accruing it.',
    ],
    warnings: baseWarnings(ctx, stubs),
  };
}

const EMOLUMENT_BANDS: [number, number | null, string][] = [
  [0, 1_000_000, 'Up to ₦1,000,000'],
  [1_000_000.01, 2_500_000, '₦1,000,001 - ₦2,500,000'],
  [2_500_000.01, 5_000_000, '₦2,500,001 - ₦5,000,000'],
  [5_000_000.01, 10_000_000, '₦5,000,001 - ₦10,000,000'],
  [10_000_000.01, 20_000_000, '₦10,000,001 - ₦20,000,000'],
  [20_000_000.01, null, 'Above ₦20,000,000'],
];

function accountantStaffCostNote(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const t = stubs.map(slip).reduce(addSlips, ZERO);
  const months = monthsBetween(ctx.period.from, ctx.period.to).filter((m) => stubs.some((s) => monthOf(s) === m));
  const monthlyHeads = months.map((m) => new Set(stubs.filter((s) => monthOf(s) === m).map((s) => s.employee_id)).size);
  const average = monthlyHeads.length ? r2(monthlyHeads.reduce((a, b) => a + b, 0) / monthlyHeads.length) : 0;
  const closing = monthlyHeads[monthlyHeads.length - 1] ?? 0;
  const costRows = [
    { item: 'Salaries, wages and allowances', amount: r2(t.basic + t.housing + t.transport + t.utility) },
    { item: 'Incentive, overtime and bonus', amount: r2(t.adHoc) },
    { item: 'Employer pension contributions (defined contribution)', amount: r2(t.pensionER) },
    { item: 'NSITF (employees’ compensation)', amount: r2(t.nsitf) },
  ];
  const byDept = groupBy(stubs.filter((s) => monthOf(s) === months[months.length - 1]), (s) => str(emp.get(s.employee_id)?.department) || 'Unassigned');
  const deptRows = [...byDept.entries()].map(([dept, ss]) => ({ dept, headcount: new Set(ss.map((s) => s.employee_id)).size })).sort((a, b) => a.dept.localeCompare(b.dept));
  const perEmployee = emp.ids.map((id) => stubs.filter((s) => s.employee_id === id).reduce((a, s) => a + n(s.gross_pay), 0));
  const bandRows = EMOLUMENT_BANDS.map(([lo, hi, label]) => ({ band: label, headcount: perEmployee.filter((v) => v >= lo && (hi === null || v <= hi)).length }));
  return {
    tables: [
      { title: 'Staff costs', columns: [{ key: 'item', label: '' }, { key: 'amount', label: 'Amount', type: 'money' }], rows: costRows, totals: sumRows(costRows, ['amount'], { item: 'Total staff costs' }) },
      { title: 'Number of employees', columns: [{ key: 'item', label: '' }, { key: 'value', label: 'Number', type: 'number' }], rows: [{ item: 'Average monthly number of employees', value: average }, { item: 'Employees at end of period', value: closing }] },
      { title: 'Employees at end of period by department', columns: [{ key: 'dept', label: 'Department' }, { key: 'headcount', label: 'Number', type: 'number' }], rows: deptRows, totals: sumRows(deptRows, ['headcount'], { dept: 'Total' }) },
      { title: 'Employees by gross emoluments for the period', columns: [{ key: 'band', label: 'Gross emoluments' }, { key: 'headcount', label: 'Number', type: 'number' }], rows: bandRows, totals: sumRows(bandRows, ['headcount'], { band: 'Total' }) },
    ],
    notes: [
      'Short-term employee benefits are expensed as the service is rendered; employer pension contributions under the Pension Reform Act 2014 are a defined-contribution plan (IAS 19 / IFRS for SMEs s.28), expensed when due with no further obligation.',
      'Directors’ emoluments and key management personnel compensation are disclosed separately; identify those employees before finalising the note.',
      'ITF levy, if the company is liable, is accrued as a staff cost (see the Statutory liabilities report).',
    ],
    warnings: baseWarnings(ctx, stubs),
  };
}

// ── Management ───────────────────────────────────────────────────────────────

const MGMT_BASIS = 'Management information (not a statutory filing)';

function mgmtCostTrend(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const months = monthsBetween(ctx.period.from, ctx.period.to);
  const rows = months.map((m) => {
    const ms = stubs.filter((s) => monthOf(s) === m);
    const t = ms.map(slip).reduce(addSlips, ZERO);
    const heads = new Set(ms.map((s) => s.employee_id)).size;
    const cost = t.gross + t.pensionER + t.nsitf;
    return { month: monthName(m), headcount: heads, gross: r2(t.gross), adHoc: r2(t.adHoc), pensionER: r2(t.pensionER), nsitf: r2(t.nsitf), cost: r2(cost), paye: r2(t.paye), net: r2(t.net), perHead: heads ? r2(cost / heads) : 0 };
  });
  const totals = sumRows(rows, ['gross', 'adHoc', 'pensionER', 'nsitf', 'cost', 'paye', 'net'], { month: 'Total' });
  return {
    tables: [{
      title: 'Cost of employment by month',
      columns: [
        { key: 'month', label: 'Month' }, { key: 'headcount', label: 'Headcount', type: 'number' }, { key: 'gross', label: 'Gross pay', type: 'money' },
        { key: 'adHoc', label: 'of which incentive/OT/bonus', type: 'money' }, { key: 'pensionER', label: 'Employer pension', type: 'money' },
        { key: 'nsitf', label: 'NSITF', type: 'money' }, { key: 'cost', label: 'Total cost', type: 'money' }, { key: 'paye', label: 'PAYE', type: 'money' },
        { key: 'net', label: 'Net pay', type: 'money' }, { key: 'perHead', label: 'Cost per head', type: 'money' },
      ],
      rows,
      totals,
    }],
    notes: ['Total cost = gross pay + employer pension + NSITF (ITF levy excluded; it is annual).'],
    warnings: baseWarnings(ctx, stubs),
  };
}

function mgmtDepartments(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const byDept = groupBy(stubs, (s) => str(emp.get(s.employee_id)?.department) || 'Unassigned');
  const grand = stubs.map(slip).reduce(addSlips, ZERO);
  const grandCost = grand.gross + grand.pensionER + grand.nsitf;
  const rows = [...byDept.entries()].map(([dept, ss]) => {
    const t = ss.map(slip).reduce(addSlips, ZERO);
    const cost = t.gross + t.pensionER + t.nsitf;
    return { dept, headcount: new Set(ss.map((s) => s.employee_id)).size, regular: r2(t.regular), adHoc: r2(t.adHoc), gross: r2(t.gross), employer: r2(t.pensionER + t.nsitf), cost: r2(cost), share: grandCost ? r2((cost / grandCost) * 100) : 0 };
  }).sort((a, b) => b.cost - a.cost);
  return {
    tables: [{
      title: 'Payroll cost by department',
      columns: [
        { key: 'dept', label: 'Department' }, { key: 'headcount', label: 'Employees', type: 'number' }, { key: 'regular', label: 'Regular pay', type: 'money' },
        { key: 'adHoc', label: 'Incentive/OT/bonus', type: 'money' }, { key: 'gross', label: 'Gross', type: 'money' }, { key: 'employer', label: 'Employer costs', type: 'money' },
        { key: 'cost', label: 'Total cost', type: 'money' }, { key: 'share', label: '% of total', type: 'percent' },
      ],
      rows,
      totals: sumRows(rows, ['regular', 'adHoc', 'gross', 'employer', 'cost', 'share'], { dept: 'Total' }),
    }],
    notes: [],
    warnings: baseWarnings(ctx, stubs),
  };
}

function previousMonth(ym: string): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function mgmtVariance(ctx: NgReportContext): NgBuildResult {
  const cur = ctx.period.to.slice(0, 7);
  const prev = previousMonth(cur);
  const curStubs = ctx.stubs.filter((s) => monthOf(s) === cur);
  const prevStubs = ctx.stubs.filter((s) => monthOf(s) === prev);
  const emp = employeesIn(ctx, [...curStubs, ...prevStubs]);
  const total = (ss: NgReportStub[], id: string) => ss.filter((s) => s.employee_id === id).map(slip).reduce(addSlips, ZERO);
  const rows = emp.ids.map((id) => {
    const e = emp.get(id);
    const a = total(prevStubs, id);
    const b = total(curStubs, id);
    const inPrev = prevStubs.some((s) => s.employee_id === id);
    const inCur = curStubs.some((s) => s.employee_id === id);
    const change = b.gross - a.gross;
    const pct = a.gross ? (change / a.gross) * 100 : null;
    const status = !inPrev ? 'New' : !inCur ? 'Not paid this month' : Math.abs(change) < 0.005 ? 'No change' : Math.abs(pct ?? 0) >= 10 ? 'Review (≥10%)' : 'Changed';
    return { name: fullName(e, id), dept: str(e?.department) || '-', prevGross: r2(a.gross), curGross: r2(b.gross), change: r2(change), pct: pct === null ? null : r2(pct), prevNet: r2(a.net), curNet: r2(b.net), status };
  }).sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
  return {
    tables: [{
      title: `${monthName(cur)} compared with ${monthName(prev)}`,
      columns: [
        { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'prevGross', label: `Gross ${monthName(prev)}`, type: 'money' },
        { key: 'curGross', label: `Gross ${monthName(cur)}`, type: 'money' }, { key: 'change', label: 'Change', type: 'money' }, { key: 'pct', label: 'Change %', type: 'percent' },
        { key: 'prevNet', label: `Net ${monthName(prev)}`, type: 'money' }, { key: 'curNet', label: `Net ${monthName(cur)}`, type: 'money' }, { key: 'status', label: 'Status' },
      ],
      rows,
      totals: sumRows(rows, ['prevGross', 'curGross', 'change', 'prevNet', 'curNet'], { name: 'Total' }),
    }],
    notes: ['Approve every “Review”, “New” and “Not paid this month” line before releasing salaries — this is the main control against payroll errors and ghost employees.'],
    warnings: curStubs.length ? [] : ['No processed pay run for this month.'],
  };
}

function mgmtAdHoc(ctx: NgReportContext): NgBuildResult {
  const stubs = ctx.stubs.filter((s) => inPeriod(s, ctx.period));
  const emp = employeesIn(ctx, stubs);
  const rows = emp.ids.map((id) => {
    const e = emp.get(id);
    const t = stubs.filter((s) => s.employee_id === id).map(slip).reduce(addSlips, ZERO);
    return { name: fullName(e, id), dept: str(e?.department) || '-', basic: r2(t.basic), incentive: r2(t.incentive), overtime: r2(t.overtime), bonus: r2(t.bonus), other: r2(t.other), total: r2(t.adHoc), pct: t.basic ? r2((t.adHoc / t.basic) * 100) : 0 };
  }).filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const totals = sumRows(rows, ['basic', 'incentive', 'overtime', 'bonus', 'other', 'total'], { name: 'Total' });
  totals.pct = (totals.basic as number) ? r2(((totals.total as number) / (totals.basic as number)) * 100) : 0;
  return {
    tables: [{
      title: 'Incentive, overtime and bonus',
      columns: [
        { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'basic', label: 'Basic', type: 'money' },
        { key: 'incentive', label: 'Incentive', type: 'money' }, { key: 'overtime', label: 'Overtime', type: 'money' }, { key: 'bonus', label: 'Bonus', type: 'money' },
        { key: 'other', label: 'Other', type: 'money' }, { key: 'total', label: 'Total ad hoc', type: 'money' }, { key: 'pct', label: '% of basic', type: 'percent' },
      ],
      rows,
      totals,
    }],
    notes: ['Ad hoc pay is taxed at the marginal rate and is not pensionable.'],
    warnings: baseWarnings(ctx, stubs),
  };
}

function mgmtHeadcount(ctx: NgReportContext): NgBuildResult {
  const months = monthsBetween(ctx.period.from, ctx.period.to);
  const lastDay = (ym: string) => `${ym}-${String(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate()).padStart(2, '0')}`;
  const activeAt = (date: string) => ctx.employees.filter((e) => (e.hire_date ?? '') <= date && (!e.termination_date || e.termination_date > date)).length;
  const rows = months.map((m) => {
    const start = `${m}-01`;
    const end = lastDay(m);
    const opening = activeAt(lastDay(previousMonth(m)));
    const joiners = ctx.employees.filter((e) => (e.hire_date ?? '') >= start && (e.hire_date ?? '') <= end).length;
    const leavers = ctx.employees.filter((e) => e.termination_date && e.termination_date >= start && e.termination_date <= end).length;
    const closing = activeAt(end);
    const paid = new Set(ctx.stubs.filter((s) => monthOf(s) === m).map((s) => s.employee_id)).size;
    return { month: monthName(m), opening, joiners, leavers, closing, paid, turnover: opening ? r2((leavers / opening) * 100) : 0 };
  });
  return {
    tables: [{
      title: 'Headcount movement',
      columns: [
        { key: 'month', label: 'Month' }, { key: 'opening', label: 'Opening', type: 'number' }, { key: 'joiners', label: 'Joiners', type: 'number' },
        { key: 'leavers', label: 'Leavers', type: 'number' }, { key: 'closing', label: 'Closing', type: 'number' }, { key: 'paid', label: 'Paid in payroll', type: 'number' },
        { key: 'turnover', label: 'Leaver rate %', type: 'percent' },
      ],
      rows,
      totals: sumRows(rows, ['joiners', 'leavers'], { month: 'Total' }),
    }],
    notes: ['Closing headcount and “paid in payroll” should agree; a difference means someone active was not paid, or someone was paid after leaving.'],
    warnings: [],
  };
}

// ── Catalogue ────────────────────────────────────────────────────────────────

export const NG_PAYROLL_REPORTS: NgReportDef[] = [
  { id: 'sirs-monthly-paye', group: 'sirs', title: 'Monthly PAYE Remittance Schedule', description: 'Employees, reliefs and PAYE for each State IRS, with a summary of what to remit to each.', periodKind: 'month', authority: 'State Internal Revenue Service', legalBasis: PAYE_BASIS, dueNote: 'Remit by the 10th of the following month', build: sirsMonthlySchedule },
  { id: 'sirs-annual-return', group: 'sirs', title: "Annual Employer's Return of Emoluments", description: 'Every employee’s gross emoluments, reliefs, chargeable income and tax deducted for the year (Form H1 format).', periodKind: 'year', authority: 'State Internal Revenue Service', legalBasis: PAYE_BASIS, dueNote: 'File by 31 January following the year', build: sirsAnnualReturn },
  { id: 'sirs-tax-cards', group: 'sirs', title: 'Employee Tax Deduction Cards', description: 'Month-by-month gross, reliefs and PAYE for each employee, with cumulative totals.', periodKind: 'year', authority: 'State Internal Revenue Service / employee', legalBasis: PAYE_BASIS, build: sirsTaxCards },
  { id: 'sirs-paye-by-state', group: 'sirs', title: 'PAYE by State and Month', description: 'PAYE deducted for each State IRS by month, for reconciling remittance receipts.', periodKind: 'range', authority: 'State Internal Revenue Service', legalBasis: PAYE_BASIS, build: sirsPayeByState },
  { id: 'pencom-monthly', group: 'pencom', title: 'Monthly Pension Contribution Schedule', description: 'Employee 8% and employer 10% by PFA with RSA PINs, plus the remittance summary for each PFA.', periodKind: 'month', authority: 'PFA / PFC (PenCom)', legalBasis: PENSION_BASIS, dueNote: 'Remit within 7 working days of paying salaries', build: pencomMonthlySchedule },
  { id: 'pencom-annual', group: 'pencom', title: 'Annual Pension Contribution Statement', description: 'Each employee’s monthly contributions for the year, for RSA reconciliation and the Certificate of Compliance.', periodKind: 'year', authority: 'PenCom / PFA', legalBasis: PENSION_BASIS, build: pencomAnnualStatement },
  { id: 'pencom-group-life', group: 'pencom', title: 'Group Life Insurance Schedule', description: 'Minimum life cover of 3 × annual total emolument for every employee (PRA 2014 s.4(5)).', periodKind: 'year', authority: 'Insurer / PenCom', legalBasis: PENSION_BASIS, build: pencomGroupLife },
  { id: 'acct-journal', group: 'accountant', title: 'Payroll Journal', description: 'Balanced journal entries for each month: salaries, employer costs and statutory payables.', periodKind: 'range', authority: 'External accountant / auditor', legalBasis: ACCOUNTING_BASIS, build: accountantJournal },
  { id: 'acct-register', group: 'accountant', title: 'Payroll Register', description: 'Every employee’s earnings, deductions, net pay and employer costs for the period.', periodKind: 'range', authority: 'External accountant / auditor', legalBasis: ACCOUNTING_BASIS, build: accountantRegister },
  { id: 'acct-accruals', group: 'accountant', title: 'Statutory Liabilities & Due Dates', description: 'PAYE, pension, NHF and NSITF accrued each month with due dates, plus the annual ITF levy.', periodKind: 'range', authority: 'External accountant / auditor', legalBasis: ACCOUNTING_BASIS, build: accountantAccruals },
  { id: 'acct-staff-costs', group: 'accountant', title: 'Staff Costs Note', description: 'Staff costs, employee numbers by department and emolument bands for the financial statements.', periodKind: 'year', authority: 'External accountant / auditor', legalBasis: ACCOUNTING_BASIS, build: accountantStaffCostNote },
  { id: 'mgmt-cost-trend', group: 'management', title: 'Cost of Employment Trend', description: 'Headcount, gross pay, employer costs and cost per head by month.', periodKind: 'year', authority: 'Management', legalBasis: MGMT_BASIS, build: mgmtCostTrend },
  { id: 'mgmt-departments', group: 'management', title: 'Payroll Cost by Department', description: 'Regular pay, ad hoc pay and total cost for each department, ranked.', periodKind: 'range', authority: 'Management', legalBasis: MGMT_BASIS, build: mgmtDepartments },
  { id: 'mgmt-variance', group: 'management', title: 'Month-on-Month Variance', description: 'Each employee’s pay against last month, flagging new starters, missing staff and changes of 10% or more.', periodKind: 'month', authority: 'Management', legalBasis: MGMT_BASIS, build: mgmtVariance },
  { id: 'mgmt-adhoc', group: 'management', title: 'Incentive, Overtime & Bonus Analysis', description: 'Ad hoc pay by employee and as a percentage of basic.', periodKind: 'range', authority: 'Management', legalBasis: MGMT_BASIS, build: mgmtAdHoc },
  { id: 'mgmt-headcount', group: 'management', title: 'Headcount Movement', description: 'Opening, joiners, leavers and closing headcount by month, checked against who was paid.', periodKind: 'year', authority: 'Management', legalBasis: MGMT_BASIS, build: mgmtHeadcount },
];

export function buildNgPayrollReport(id: string, ctx: NgReportContext): NgReport {
  const def = NG_PAYROLL_REPORTS.find((r) => r.id === id);
  if (!def) throw new Error(`Unknown report ${id}`);
  const out = def.build(ctx);
  return {
    id: def.id,
    group: def.group,
    title: def.title,
    authority: def.authority,
    legalBasis: def.legalBasis,
    dueNote: def.dueNote,
    periodLabel: periodLabelFor(def.periodKind, ctx.period),
    ...out,
  };
}
