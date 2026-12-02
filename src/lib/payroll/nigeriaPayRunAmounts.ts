/** Period amounts for the Nigerian pay-run screen (shared with the dialog's totals). */
import { getPayPeriodsPerYear, type PayFrequency } from '@/lib/payrollCalculator';
import { resolveAdHoc, type AdHocInput } from '@/lib/payroll/nigeriaEarnings';
import {
  deductionTypeLabel,
  resolvePayStructure,
  splitByStructure,
  structureMultiple,
  type AdHocEarning,
  type OtherDeduction,
  type OtherDeductionType,
} from '@/lib/payroll/payStructure';
import { calculateNigeriaPayStub, nigeriaProfileFromStatutory } from '@/lib/payroll/nigeriaPayStub';
import { allocateRecovery, type AdvancePlan } from '@/lib/payroll/payrollAdvances';

export interface NigeriaPayRunEmployee {
  id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  pay_frequency: string;
  annual_salary: number | null;
  hourly_rate: number | null;
  statutory_profile?: unknown;
  compensation_structure?: unknown;
  cpp_exempt?: boolean | null;
  ei_exempt?: boolean | null;
}

export interface NigeriaAdHocEntry {
  selected: boolean;
  regularHours: number;
  incentive?: AdHocInput;
  overtime?: AdHocInput;
  bonusAdHoc?: AdHocInput;
  /** Other ad hoc earnings on this run: taxable, pensionable when flagged. */
  extraEarnings?: RunEarningInput[];
  /** Deductions on this run: salary advance, OT recovery, loan, cooperative, … */
  deductions?: RunDeductionInput[];
}

export interface RunEarningInput {
  id: string;
  label: string;
  input: AdHocInput;
  pensionable: boolean;
}

export interface RunDeductionInput {
  id: string;
  type: OtherDeductionType;
  label?: string;
  input: AdHocInput;
}

export type AdHocField = 'incentive' | 'overtime' | 'bonusAdHoc';

/** Period amounts for one employee, in naira. */
export function nigeriaEntryAmounts(
  employee: NigeriaPayRunEmployee,
  entry: NigeriaAdHocEntry,
  payPeriodEnd: string,
  advances?: { plan: AdvancePlan; overtimePensionable: boolean },
  /** organizations.payroll_policy (company pay structure). */
  payrollPolicy?: unknown,
) {
  const periods = getPayPeriodsPerYear((employee.pay_frequency || 'monthly') as PayFrequency);
  const profile = nigeriaProfileFromStatutory(employee.statutory_profile, payrollPolicy);
  const resolved = resolvePayStructure(employee.compensation_structure, payrollPolicy);
  const regular = employee.annual_salary
    ? (profile.salaryBasis === 'basic'
      ? (employee.annual_salary / periods) * structureMultiple(resolved.structure)
      : employee.annual_salary / periods)
    : (employee.hourly_rate || 0) * (entry.regularHours || 0);
  const split = splitByStructure(regular, resolved.structure);
  const parts = { basic: split.basic, total: split.total, lines: split.lines };
  const incentive = resolveAdHoc(entry.incentive, parts.basic);
  const overtime = resolveAdHoc(entry.overtime, parts.basic);
  const bonus = resolveAdHoc(entry.bonusAdHoc, parts.basic);
  const adHocEarnings: AdHocEarning[] = (entry.extraEarnings ?? [])
    .map((e) => ({ label: e.label.trim() || 'Other Earning', amount: resolveAdHoc(e.input, parts.basic), pensionable: e.pensionable }))
    .filter((e) => e.amount > 0);
  const runDeductions: OtherDeduction[] = (entry.deductions ?? [])
    .map((d) => ({ type: d.type, label: d.label?.trim() || deductionTypeLabel(d.type), amount: resolveAdHoc(d.input, parts.basic) }))
    .filter((d) => d.amount > 0);

  const estimate = calculateNigeriaPayStub(
    {
      employeeId: employee.id,
      province: '',
      payFrequency: (employee.pay_frequency || 'monthly') as PayFrequency,
      annualSalary: employee.annual_salary || undefined,
      hourlyRate: employee.hourly_rate || undefined,
      regularHours: entry.regularHours || 0,
      overtimeHours: 0,
      vacationHours: 0,
      sickHours: 0,
      bonus,
      commission: incentive,
      otherEarnings: 0,
      overtimeAmount: overtime,
      advanceOvertime: advances?.plan.overtime ?? 0,
      advanceOtherEarnings: advances?.plan.otherEarnings ?? 0,
      pensionableExtra: advances?.overtimePensionable ? advances.plan.overtime : 0,
      payStructure: resolved.structure,
      recurringDeductions: resolved.deductions,
      adHocEarnings,
      runDeductions,
      td1FederalClaim: 0,
      td1ProvincialClaim: 0,
      additionalTaxDeduction: 0,
      ytdGross: 0,
      ytdCpp: 0,
      ytdEi: 0,
      ytdFederalTax: 0,
      ytdProvincialTax: 0,
      cppExempt: !!employee.cpp_exempt,
      eiExempt: !!employee.ei_exempt,
    },
    profile,
    payPeriodEnd,
  );
  const recovery = advances ? allocateRecovery(advances.plan, estimate.netPay).total : 0;
  return { parts, structureSource: resolved.source, adHocEarnings, runDeductions, incentive, overtime, bonus, estimate, advanceEarnings: (advances?.plan.overtime ?? 0) + (advances?.plan.otherEarnings ?? 0), recovery, netAfterAdvances: Math.round((estimate.netPay - recovery) * 100) / 100 };
}

