/** Period amounts for the Nigerian pay-run screen (shared with the dialog's totals). */
import { getPayPeriodsPerYear, type PayFrequency } from '@/lib/payrollCalculator';
import { periodRegularPay, resolveAdHoc, splitNigeriaRegular, type AdHocInput } from '@/lib/payroll/nigeriaEarnings';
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
  cpp_exempt?: boolean | null;
  ei_exempt?: boolean | null;
}

export interface NigeriaAdHocEntry {
  selected: boolean;
  regularHours: number;
  incentive?: AdHocInput;
  overtime?: AdHocInput;
  bonusAdHoc?: AdHocInput;
}

export type AdHocField = 'incentive' | 'overtime' | 'bonusAdHoc';

/** Period amounts for one employee, in naira. */
export function nigeriaEntryAmounts(
  employee: NigeriaPayRunEmployee,
  entry: NigeriaAdHocEntry,
  payPeriodEnd: string,
  advances?: { plan: AdvancePlan; overtimePensionable: boolean },
) {
  const periods = getPayPeriodsPerYear((employee.pay_frequency || 'monthly') as PayFrequency);
  const profile = nigeriaProfileFromStatutory(employee.statutory_profile);
  const regular = employee.annual_salary
    ? periodRegularPay(employee.annual_salary, periods, profile.salaryBasis)
    : (employee.hourly_rate || 0) * (entry.regularHours || 0);
  const parts = splitNigeriaRegular(regular);
  const incentive = resolveAdHoc(entry.incentive, parts.basic);
  const overtime = resolveAdHoc(entry.overtime, parts.basic);
  const bonus = resolveAdHoc(entry.bonusAdHoc, parts.basic);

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
  return { parts, incentive, overtime, bonus, estimate, advanceEarnings: (advances?.plan.overtime ?? 0) + (advances?.plan.otherEarnings ?? 0), recovery, netAfterAdvances: Math.round((estimate.netPay - recovery) * 100) / 100 };
}

