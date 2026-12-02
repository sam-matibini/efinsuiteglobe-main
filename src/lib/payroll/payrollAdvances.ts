/**
 * Payroll advances: money paid to an employee between pay runs.
 *
 *   overtime       Overtime paid in advance (e.g. weekly) without PAYE or pension.
 *                  The next pay run adds it to gross pay so PAYE — and pension, where
 *                  company policy makes overtime advances pensionable — is calculated,
 *                  then deducts it from net pay because the cash was already paid.
 *   other_earning  Bonus, allowance or incentive paid in advance: same treatment
 *                  (taxed in the run, not pensionable), then deducted from net.
 *   salary         Advance against regular salary: not extra income, so it is only
 *                  deducted from net pay.
 *
 * Earnings advances are added to gross once. Recovery from net pay never takes net
 * below zero; anything left is carried to the next pay run.
 *
 * Status is derived from the recoveries recorded against each advance, and
 * recoveries cascade from their pay run, so deleting or re-processing a pay run
 * releases its advances automatically.
 */

export type AdvanceType = 'overtime' | 'other_earning' | 'salary';

export const ADVANCE_TYPE_LABELS: Record<AdvanceType, string> = {
  overtime: 'Overtime advance',
  other_earning: 'Other earnings advance (bonus, allowance)',
  salary: 'Salary advance',
};

export interface PayrollAdvance {
  id: string;
  employee_id: string;
  advance_type: AdvanceType;
  amount: number;
  paid_date: string;
  reference?: string | null;
  description?: string | null;
  cancelled_at?: string | null;
}

export interface AdvanceRecovery {
  advance_id: string;
  pay_run_id: string;
  amount_recovered: number;
  earnings_included: boolean;
}

export type AdvanceState = 'outstanding' | 'part_recovered' | 'recovered' | 'cancelled';

export interface AdvanceStatus {
  advance: PayrollAdvance;
  recovered: number;
  outstanding: number;
  earningsIncluded: boolean;
  state: AdvanceState;
  payRunIds: string[];
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const isEarningsAdvance = (t: AdvanceType) => t === 'overtime' || t === 'other_earning';

/** Status of every advance from its recoveries, optionally ignoring one pay run (when re-processing it). */
export function advanceStatuses(advances: PayrollAdvance[], recoveries: AdvanceRecovery[], excludePayRunId?: string): AdvanceStatus[] {
  return advances.map((advance) => {
    const mine = recoveries.filter((r) => r.advance_id === advance.id && r.pay_run_id !== excludePayRunId);
    const recovered = r2(mine.reduce((s, r) => s + Number(r.amount_recovered || 0), 0));
    const outstanding = r2(Math.max(0, Number(advance.amount) - recovered));
    const earningsIncluded = mine.some((r) => r.earnings_included);
    const state: AdvanceState = advance.cancelled_at
      ? 'cancelled'
      : outstanding <= 0.004
        ? 'recovered'
        : recovered > 0
          ? 'part_recovered'
          : 'outstanding';
    return { advance, recovered, outstanding, earningsIncluded, state, payRunIds: [...new Set(mine.map((r) => r.pay_run_id))] };
  });
}

export interface AdvancePlanItem {
  advanceId: string;
  type: AdvanceType;
  amount: number;
  paidDate: string;
  reference: string | null;
  /** Add to gross earnings in this run (earnings advance not yet included). */
  includeEarnings: boolean;
  /** Still to be deducted from net pay. */
  outstanding: number;
}

export interface AdvancePlan {
  /** Overtime advances to add to gross in this run. */
  overtime: number;
  /** Other earnings advances to add to gross in this run. */
  otherEarnings: number;
  items: AdvancePlanItem[];
}

/** Open advances for one employee that belong in a run ending on `payPeriodEnd`. */
export function planAdvancesForRun(statuses: AdvanceStatus[], employeeId: string, payPeriodEnd: string): AdvancePlan {
  const items = statuses
    .filter((s) => s.advance.employee_id === employeeId && s.state !== 'cancelled' && s.advance.paid_date <= payPeriodEnd)
    .filter((s) => s.outstanding > 0.004 || (isEarningsAdvance(s.advance.advance_type) && !s.earningsIncluded))
    .sort((a, b) => a.advance.paid_date.localeCompare(b.advance.paid_date) || a.advance.id.localeCompare(b.advance.id))
    .map((s) => ({
      advanceId: s.advance.id,
      type: s.advance.advance_type,
      amount: r2(Number(s.advance.amount)),
      paidDate: s.advance.paid_date,
      reference: s.advance.reference ?? null,
      includeEarnings: isEarningsAdvance(s.advance.advance_type) && !s.earningsIncluded,
      outstanding: s.outstanding,
    }));
  const sum = (t: AdvanceType) => r2(items.filter((i) => i.includeEarnings && i.type === t).reduce((s, i) => s + i.amount, 0));
  return { overtime: sum('overtime'), otherEarnings: sum('other_earning'), items };
}

export interface RecoveryLine {
  advanceId: string;
  type: AdvanceType;
  paidDate: string;
  reference: string | null;
  advanceAmount: number;
  amountRecovered: number;
  earningsIncluded: boolean;
  /** Left to recover in later runs. */
  carriedForward: number;
}

export interface RecoveryResult {
  lines: RecoveryLine[];
  total: number;
  carriedForward: number;
}

/**
 * Deduct advances from net pay, oldest first, without taking net pay below zero.
 * Every plan item gets a line (even with nothing recovered) so earnings inclusion is recorded.
 */
export function allocateRecovery(plan: AdvancePlan, netBeforeRecovery: number): RecoveryResult {
  let available = Math.max(0, r2(netBeforeRecovery));
  const lines: RecoveryLine[] = plan.items.map((i) => {
    const take = r2(Math.min(i.outstanding, available));
    available = r2(available - take);
    return {
      advanceId: i.advanceId,
      type: i.type,
      paidDate: i.paidDate,
      reference: i.reference,
      advanceAmount: i.amount,
      amountRecovered: take,
      earningsIncluded: i.includeEarnings,
      carriedForward: r2(i.outstanding - take),
    };
  });
  const total = r2(lines.reduce((s, l) => s + l.amountRecovered, 0));
  return { lines, total, carriedForward: r2(lines.reduce((s, l) => s + l.carriedForward, 0)) };
}

/** Company payroll rules stored on organizations.payroll_policy. */
export interface PayrollPolicy {
  overtimeAdvancePensionable: boolean;
}

export function payrollPolicyFrom(org: { payroll_policy?: unknown } | null | undefined): PayrollPolicy {
  const p = (org?.payroll_policy && typeof org.payroll_policy === 'object' ? org.payroll_policy : {}) as Record<string, unknown>;
  return { overtimeAdvancePensionable: p.overtime_advance_pensionable === true };
}
