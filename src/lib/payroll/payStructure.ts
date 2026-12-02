/**
 * Nigerian salary structure, ad hoc earnings and other payroll deductions.
 *
 * Structure: every earning line is a percentage of BASIC pay. The standard
 * (and Earthweb Security and Intelligence Network Limited's) structure is
 *   Basic pay                   100%
 *   Housing allowance            50%
 *   Transport allowance          30%
 *   Utility/other allowance      20%
 * so regular pay = 2 × basic. A company can set its own default structure in
 * organizations.payroll_policy.pay_structure, and an employee can carry an
 * override in employees.compensation_structure (format "pct_of_basic").
 *
 * Pension (PRA 2014 s.4): the employee 8% / employer 10% base may not be
 * less than basic + housing + transport, so those three are always
 * pensionable. Other lines are pensionable only when flagged (employers may
 * include more).
 *
 * Ad hoc earnings entered on a pay run are always taxable (PAYE) and may be
 * flagged pensionable. Other deductions — salary advance, overtime (OT)
 * recovery, staff loan, cooperative, union dues, fines and other
 * discretionary items — are taken from net pay after PAYE and pension.
 */

export interface PayStructureEarning {
  key: string;
  label: string;
  /** Percent of basic pay (basic itself is 100). */
  pctOfBasic: number;
  pensionable: boolean;
}

export type OtherDeductionType =
  | 'salary_advance'
  | 'overtime'
  | 'loan'
  | 'cooperative'
  | 'union_dues'
  | 'fine'
  | 'other';

export const OTHER_DEDUCTION_TYPES: { value: OtherDeductionType; label: string }[] = [
  { value: 'salary_advance', label: 'Salary Advance' },
  { value: 'overtime', label: 'Overtime (OT) Recovery' },
  { value: 'loan', label: 'Staff Loan Repayment' },
  { value: 'cooperative', label: 'Cooperative Contribution' },
  { value: 'union_dues', label: 'Union Dues' },
  { value: 'fine', label: 'Fine / Penalty' },
  { value: 'other', label: 'Other Deduction' },
];

export const deductionTypeLabel = (t: OtherDeductionType | string | undefined): string =>
  OTHER_DEDUCTION_TYPES.find((d) => d.value === t)?.label ?? 'Other Deduction';

export type AmountMode = 'amount' | 'percent';

/** A deduction taken every pay period (set on the employee). */
export interface RecurringDeduction {
  key: string;
  type: OtherDeductionType;
  /** Shown on the payslip; defaults to the type's label. */
  label?: string;
  mode: AmountMode;
  /** Naira per period, or percent of the period's basic pay. */
  value: number;
  active?: boolean;
}

export interface NigeriaPayStructure {
  earnings: PayStructureEarning[];
}

/** Employee-level structure saved in employees.compensation_structure. */
export interface EmployeePayStructure {
  basis: 'pct_of_basic';
  /** True → `earnings` replaces the company structure for this employee. */
  overrideEarnings?: boolean;
  earnings?: PayStructureEarning[];
  deductions?: RecurringDeduction[];
}

/** Lines PRA 2014 always treats as pensionable. */
export const STATUTORY_PENSIONABLE_KEYS = ['basic', 'housing', 'transport'] as const;
export const SYSTEM_EARNING_KEYS = ['basic', 'housing', 'transport', 'utility'] as const;

export const STANDARD_NG_STRUCTURE: NigeriaPayStructure = {
  earnings: [
    { key: 'basic', label: 'Basic Salary', pctOfBasic: 100, pensionable: true },
    { key: 'housing', label: 'Housing Allowance', pctOfBasic: 50, pensionable: true },
    { key: 'transport', label: 'Transport Allowance', pctOfBasic: 30, pensionable: true },
    { key: 'utility', label: 'Utility/Other Allowance', pctOfBasic: 20, pensionable: false },
  ],
};

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function cleanEarnings(raw: unknown): PayStructureEarning[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PayStructureEarning[] = [];
  for (const l of raw) {
    if (!isObj(l)) continue;
    const key = String(l.key ?? l.system_key ?? l.id ?? '').trim();
    const label = String(l.label ?? l.description ?? '').trim();
    const pct = num(l.pctOfBasic ?? l.pct_of_basic);
    if (!key || !label || pct < 0) continue;
    const statutory = (STATUTORY_PENSIONABLE_KEYS as readonly string[]).includes(key);
    out.push({ key, label, pctOfBasic: pct, pensionable: statutory || l.pensionable === true });
  }
  // Basic must be first and 100%.
  const basic = out.find((l) => l.key === 'basic');
  if (!basic) return null;
  basic.pctOfBasic = 100;
  return [basic, ...out.filter((l) => l !== basic)];
}

function cleanDeductions(raw: unknown): RecurringDeduction[] {
  if (!Array.isArray(raw)) return [];
  const types = OTHER_DEDUCTION_TYPES.map((t) => t.value) as string[];
  return raw.filter(isObj).map((d, i) => ({
    key: String(d.key ?? `d${i}`),
    type: (types.includes(String(d.type)) ? d.type : 'other') as OtherDeductionType,
    label: typeof d.label === 'string' && d.label.trim() ? d.label.trim() : undefined,
    mode: d.mode === 'percent' ? 'percent' : 'amount',
    value: Math.max(0, num(d.value)),
    active: d.active !== false,
  }));
}

/** Company default structure from organizations.payroll_policy.pay_structure. */
export function companyPayStructure(payrollPolicy: unknown): NigeriaPayStructure | null {
  const p = isObj(payrollPolicy) ? payrollPolicy : {};
  const s = isObj(p.pay_structure) ? p.pay_structure : null;
  const earnings = s ? cleanEarnings(s.earnings) : null;
  return earnings ? { earnings } : null;
}

/**
 * Reads employees.compensation_structure. New saves use basis "pct_of_basic". The older
 * editor stored lines as % of annual salary; those are converted by their ratio to basic
 * (50/25/15/10 of salary → 100/50/30/20 of basic) but never override the company structure
 * on their own, so existing employees keep the pay the engine has always given them.
 */
export function employeePayStructure(raw: unknown): EmployeePayStructure {
  if (isObj(raw) && raw.basis === 'pct_of_basic') {
    return {
      basis: 'pct_of_basic',
      overrideEarnings: raw.overrideEarnings === true,
      earnings: cleanEarnings(raw.earnings) ?? undefined,
      deductions: cleanDeductions(raw.deductions),
    };
  }
  return { basis: 'pct_of_basic', overrideEarnings: false, earnings: legacyEarnings(raw) ?? undefined, deductions: [] };
}

function legacyEarnings(raw: unknown): PayStructureEarning[] | null {
  const lines = isObj(raw) ? (Array.isArray(raw.items) ? raw.items : Array.isArray(raw.lines) ? raw.lines : null) : null;
  if (!lines) return null;
  const earnings = lines.filter((l): l is Record<string, unknown> => isObj(l) && l.kind === 'earning');
  const basicLine = earnings.find((l) => l.system_key === 'basic' || /basic/i.test(String(l.description ?? '')));
  const basicRate = num(basicLine?.ratePct);
  if (!basicLine || basicRate <= 0) return null;
  return cleanEarnings(
    earnings.map((l) => {
      const sys = typeof l.system_key === 'string' ? l.system_key : '';
      const key = l === basicLine ? 'basic' : sys || String(l.id ?? '');
      return {
        key,
        label: key === 'basic' ? 'Basic Salary' : String(l.description ?? ''),
        pctOfBasic: r2((num(l.ratePct) / basicRate) * 100),
        pensionable: (STATUTORY_PENSIONABLE_KEYS as readonly string[]).includes(key),
      };
    }),
  );
}

export type StructureSource = 'employee' | 'company' | 'standard';

/** Earnings structure for one employee: employee override → company default → standard. */
export function resolvePayStructure(
  employeeRaw: unknown,
  payrollPolicy: unknown,
): { structure: NigeriaPayStructure; source: StructureSource; deductions: RecurringDeduction[] } {
  const emp = employeePayStructure(employeeRaw);
  const deductions = (emp.deductions ?? []).filter((d) => d.active !== false && d.value > 0);
  if (emp.overrideEarnings && emp.earnings) return { structure: { earnings: emp.earnings }, source: 'employee', deductions };
  const company = companyPayStructure(payrollPolicy);
  if (company) return { structure: company, source: 'company', deductions };
  return { structure: STANDARD_NG_STRUCTURE, source: 'standard', deductions };
}

/** Regular pay ÷ basic pay. */
export function structureMultiple(s: NigeriaPayStructure): number {
  const m = s.earnings.reduce((sum, l) => sum + l.pctOfBasic, 0) / 100;
  return m > 0 ? m : 1;
}

export interface StructureLineAmount extends PayStructureEarning {
  amount: number;
}

export interface StructureSplit {
  lines: StructureLineAmount[];
  basic: number;
  /** Sum of pensionable lines (never less than basic + housing + transport). */
  pensionable: number;
  total: number;
}

/** Split one period's regular pay over the structure. The last line takes the rounding. */
export function splitByStructure(regular: number, s: NigeriaPayStructure = STANDARD_NG_STRUCTURE): StructureSplit {
  const basic = regular / structureMultiple(s);
  let allocated = 0;
  const lines = s.earnings.map((l, i) => {
    const isLast = i === s.earnings.length - 1;
    const amount = isLast ? r2(regular - allocated) : r2((basic * l.pctOfBasic) / 100);
    allocated = r2(allocated + amount);
    return { ...l, amount };
  });
  const pensionable = lines.filter((l) => l.pensionable).reduce((sum, l) => sum + l.amount, 0);
  return { lines, basic: lines[0]?.amount ?? 0, pensionable: r2(pensionable), total: r2(regular) };
}

export function regularFromBasicWith(basic: number, s: NigeriaPayStructure): number {
  return basic * structureMultiple(s);
}

/** "Housing Allowance (50% of basic)"; basic shows its plain label. */
export function structureLineLabel(l: { key: string; label: string; pctOfBasic?: number }): string {
  if (l.key === 'basic' || l.pctOfBasic === undefined) return l.label;
  return `${l.label} (${+l.pctOfBasic.toFixed(2)}% of basic)`;
}

// ── Per-run ad hoc earnings and deductions ──────────────────────────────────

/** A one-off earning on a pay run: always taxable, optionally pensionable. */
export interface AdHocEarning {
  label: string;
  amount: number;
  pensionable?: boolean;
}

/** A deduction taken from net pay (recurring or one-off). */
export interface OtherDeduction {
  type: OtherDeductionType;
  label: string;
  amount: number;
  recurring?: boolean;
}

export function resolveAmount(mode: AmountMode, value: number, periodBasic: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return r2(mode === 'percent' ? (periodBasic * value) / 100 : value);
}

export function recurringDeductionLines(list: RecurringDeduction[], periodBasic: number): OtherDeduction[] {
  return list
    .filter((d) => d.active !== false)
    .map((d) => ({ type: d.type, label: d.label || deductionTypeLabel(d.type), amount: resolveAmount(d.mode, d.value, periodBasic), recurring: true }))
    .filter((d) => d.amount > 0);
}

/**
 * Takes deductions from the net pay available, in order. A deduction larger than what is
 * left is reduced so net pay never goes below zero; the shortfall is reported.
 */
export function applyOtherDeductions(available: number, items: OtherDeduction[]) {
  let left = Math.max(0, r2(available));
  const applied: OtherDeduction[] = [];
  let shortfall = 0;
  for (const d of items) {
    const take = Math.min(left, r2(d.amount));
    if (take < d.amount) shortfall = r2(shortfall + d.amount - take);
    if (take > 0) {
      applied.push({ ...d, amount: r2(take) });
      left = r2(left - take);
    }
  }
  return { applied, total: r2(applied.reduce((s, d) => s + d.amount, 0)), shortfall };
}

export function cleanAdHocEarnings(list: AdHocEarning[] | undefined): AdHocEarning[] {
  return (list ?? [])
    .map((e) => ({ label: (e.label || '').trim() || 'Other Earning', amount: r2(Math.max(0, num(e.amount))), pensionable: !!e.pensionable }))
    .filter((e) => e.amount > 0);
}
