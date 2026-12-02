// Nigerian pay slip calculation for pay runs.
//
// Pay structure (see nigeriaEarnings.ts): regular pay = basic + housing (50% of basic)
// + transport (30%) + utility/other (20%). Incentive, overtime and bonus are ad hoc,
// entered as a % of basic or a fixed amount.
//
// Law applied (pay periods from 1 Jan 2026):
//   PAYE     Nigeria Tax Act 2025: bands 0–25% on annual chargeable income;
//            reliefs: pension, NHF, life assurance and rent relief
//            (20% of annual rent, max ₦500,000). CRA abolished. Pre-2026 periods use PITA.
//            Regular pay is annualised; ad hoc pay is taxed at the marginal rate.
//   Pension  Pension Reform Act 2014: employee 8% + employer 10% (minimums) of
//            basic + housing + transport. Utility and ad hoc pay are not pensionable.
//   NHF      National Housing Fund Act (as amended by the Business Facilitation Act 2022):
//            2.5% of basic, voluntary for private-sector employees (opt-in).
//   NSITF    Employees' Compensation Act 2010: employer-only 1% of total monthly payroll.
//
// The result reuses the generic pay-stub columns so remittances, slips and journals keep
// working:  cppContribution = pension (employee), cppEmployer = pension (employer),
//           eiPremium = NHF (employee), eiEmployer = NSITF (employer), federalTax = PAYE,
//           commission = incentive.
import { calculateNigeriaAnnualPaye } from '@/data/nigeriaPayrollRules';
import {
  calculateEarnings,
  getPayPeriodsPerYear,
  type EmployeePayInfo,
  type PayStubCalculation,
} from '@/lib/payrollCalculator';
import { type NigeriaSalaryBasis } from '@/lib/payroll/nigeriaEarnings';
import {
  applyOtherDeductions,
  cleanAdHocEarnings,
  recurringDeductionLines,
  splitByStructure,
  STANDARD_NG_STRUCTURE,
  structureMultiple,
} from '@/lib/payroll/payStructure';

export const NG_PENSION_EMPLOYEE_RATE = 0.08;
export const NG_PENSION_EMPLOYER_RATE = 0.10;
export const NG_NSITF_EMPLOYER_RATE = 0.01;
export const NG_NHF_RATE = 0.025;

/** Nigerian inputs, read from employees.statutory_profile. Amounts are annual naira. */
export interface NigeriaPayProfile {
  /** How annual_salary is read: total regular pay ("package", default) or basic pay. */
  salaryBasis?: NigeriaSalaryBasis;
  annualRent?: number;
  lifeAssurancePremium?: number;
  /** NHF election (voluntary for private-sector staff). Default false. */
  nhfOptIn?: boolean;
  /** Employer may pay more than the 10% minimum (PRA 2014 s.4(1)). Percent, e.g. 10. */
  employerPensionRate?: number;
}

const num = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(String(v).replace(/[₦,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const bool = (v: unknown): boolean | undefined => {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['yes', 'y', 'true', '1', 'opt-in', 'opted in'].includes(s)) return true;
    if (['no', 'n', 'false', '0', 'opt-out', 'opted out'].includes(s)) return false;
  }
  return undefined;
};

/**
 * Company default for how annual_salary is read (organizations.payroll_policy.salary_basis).
 * Earthweb records annual BASIC pay, so its default is "basic"; others default to "package".
 */
export function companySalaryBasis(payrollPolicy: unknown): NigeriaSalaryBasis {
  const p = (payrollPolicy && typeof payrollPolicy === 'object' ? payrollPolicy : {}) as Record<string, unknown>;
  return p.salary_basis === 'basic' ? 'basic' : 'package';
}

/**
 * The employee's own salary basis, if they have one. "basic" is always a deliberate choice.
 * "package" was also saved as the employee screen's default, so it counts only when it was
 * picked on purpose (salary_basis_explicit); otherwise the company default applies.
 */
export function employeeSalaryBasis(profile: unknown): NigeriaSalaryBasis | undefined {
  const p = (profile && typeof profile === 'object' ? profile : {}) as Record<string, unknown>;
  if (p.salary_basis === 'basic') return 'basic';
  if (p.salary_basis === 'package' && p.salary_basis_explicit === true) return 'package';
  return undefined;
}

/**
 * Reads the Nigerian payroll inputs from an employee's statutory_profile JSON. Unknown keys
 * are ignored. The employee's own salary basis wins; otherwise the company default applies
 * (pass the effective policy, see companyPayrollPolicy.ts).
 */
export function nigeriaProfileFromStatutory(profile: unknown, payrollPolicy?: unknown): NigeriaPayProfile {
  const p = (profile && typeof profile === 'object' ? profile : {}) as Record<string, unknown>;
  return {
    salaryBasis: employeeSalaryBasis(p) ?? companySalaryBasis(payrollPolicy),
    annualRent: num(p.annual_rent),
    lifeAssurancePremium: num(p.life_assurance_premium),
    nhfOptIn: bool(p.nhf_opt_in) ?? (typeof p.nhf_number === 'string' && p.nhf_number.trim() !== '' ? true : undefined),
    employerPensionRate: num(p.employer_pension_rate),
  };
}

/** True for 'NG', 'Nigeria' or an object carrying either as code/name. */
export function isNigeria(country: unknown): boolean {
  if (!country) return false;
  if (typeof country === 'string') return ['ng', 'nga', 'nigeria'].includes(country.trim().toLowerCase());
  if (typeof country === 'object') {
    const c = country as { code?: unknown; name?: unknown };
    return isNigeria(c.code) || isNigeria(c.name);
  }
  return false;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Calculates one Nigerian pay slip.
 *
 * `info.commission` carries the incentive and `info.overtimeAmount` the overtime in naira
 * (both already resolved from "% of basic" or a fixed amount by the pay-run screen).
 */
export function calculateNigeriaPayStub(
  info: EmployeePayInfo,
  profile: NigeriaPayProfile = {},
  payPeriodStart?: string,
): PayStubCalculation {
  const periods = getPayPeriodsPerYear(info.payFrequency);
  const generic = calculateEarnings(info);

  // Regular pay: salaried staff by salary basis; hourly staff from hours worked.
  // "package": annual salary is total regular pay. "basic": annual salary is basic pay and
  // regular pay is basic × the structure's multiple (2.0 for 100/50/30/20).
  const structure = info.payStructure ?? STANDARD_NG_STRUCTURE;
  const regular = info.annualSalary && info.annualSalary > 0
    ? (profile.salaryBasis === 'basic' ? (info.annualSalary / periods) * structureMultiple(structure) : info.annualSalary / periods)
    : generic.regularEarnings;
  const vacationPay = generic.vacationPay;
  const split = splitByStructure(regular, structure);
  const amountOf = (key: string) => split.lines.find((l) => l.key === key)?.amount ?? 0;
  const parts = { basic: split.basic, housing: amountOf('housing'), transport: amountOf('transport'), pensionable: split.pensionable };
  const adHocList = cleanAdHocEarnings(info.adHocEarnings);
  const adHocExtra = adHocList.reduce((sum, e) => sum + e.amount, 0);
  const adHocPensionable = adHocList.filter((e) => e.pensionable).reduce((sum, e) => sum + e.amount, 0);

  const advanceOvertime = Math.max(0, info.advanceOvertime || 0);
  const advanceOther = Math.max(0, info.advanceOtherEarnings || 0);
  const overtime = (info.overtimeAmount !== undefined
    ? Math.max(0, info.overtimeAmount)
    : info.hourlyRate && info.overtimeHours > 0 ? info.overtimeHours * info.hourlyRate * 1.5 : 0) + advanceOvertime;
  const incentive = info.commission || 0;
  const bonus = info.bonus || 0;
  const other = (info.otherEarnings || 0) + advanceOther + adHocExtra;
  // Pensionable one-off pay (company policy, e.g. overtime advances, or ad hoc earnings
  // flagged pensionable): pension on it is deducted this period and relieves the one-off pay.
  const pensionableExtra = info.cppExempt ? 0 : Math.max(0, Math.min((info.pensionableExtra || 0) + adHocPensionable, overtime + bonus + incentive + other));
  const extraPensionEE = pensionableExtra * NG_PENSION_EMPLOYEE_RATE;
  const adHoc = overtime + incentive + bonus + other;

  const recurring = regular + vacationPay;
  const grossPay = recurring + adHoc;
  const annualRecurring = recurring * periods;

  const engineInput = {
    annualBasic: parts.basic * periods,
    annualHousing: parts.housing * periods,
    annualTransport: parts.transport * periods,
    annualPensionable: parts.pensionable * periods,
    annualRent: profile.annualRent,
    annualLifeAssurance: profile.lifeAssurancePremium,
    payPeriodStart,
    nhfOptIn: !info.eiExempt && (profile.nhfOptIn ?? false),
    pensionExempt: !!info.cppExempt,
  };
  const base = calculateNigeriaAnnualPaye({ ...engineInput, annualGross: annualRecurring });
  const withAdHoc = adHoc > 0
    ? calculateNigeriaAnnualPaye({ ...engineInput, annualGross: annualRecurring + adHoc, additionalRelief: extraPensionEE })
    : base;

  const paye = base.tax / periods + (withAdHoc.tax - base.tax);
  const pensionEmployee = base.pension / periods + extraPensionEE;
  const employerRate = Math.max(NG_PENSION_EMPLOYER_RATE, (profile.employerPensionRate ?? NG_PENSION_EMPLOYER_RATE * 100) / 100);
  const pensionEmployer = info.cppExempt ? 0 : (parts.pensionable + pensionableExtra) * employerRate;
  const nhf = base.nhf / periods;
  const nsitf = grossPay * NG_NSITF_EMPLOYER_RATE;
  const additional = info.additionalTaxDeduction || 0;

  const statutoryDeductions = r2(pensionEmployee) + r2(nhf) + r2(paye) + additional;
  // Other deductions (recurring, then this run's) come out of what is left after PAYE,
  // pension and NHF; net pay never goes below zero.
  const others = applyOtherDeductions(grossPay - statutoryDeductions, [
    ...recurringDeductionLines(info.recurringDeductions ?? [], parts.basic),
    ...(info.runDeductions ?? []).filter((d) => d.amount > 0),
  ]);
  const totalDeductions = statutoryDeductions + others.total;
  const totalEmployerCost = pensionEmployer + nsitf;

  return {
    regularEarnings: r2(regular),
    overtimeEarnings: r2(overtime),
    vacationPay: r2(vacationPay),
    bonus: r2(bonus),
    commission: r2(incentive),
    otherEarnings: r2(other),
    grossPay: r2(grossPay),

    cppContribution: r2(pensionEmployee),
    cpp2Contribution: 0,
    eiPremium: r2(nhf),
    federalTax: r2(paye),
    provincialTax: 0,
    additionalTax: additional,
    totalDeductions: r2(totalDeductions),

    netPay: r2(grossPay - totalDeductions),

    cppEmployer: r2(pensionEmployer),
    cpp2Employer: 0,
    eiEmployer: r2(nsitf),
    totalEmployerCost: r2(totalEmployerCost),

    ytdGross: r2(info.ytdGross + grossPay),
    ytdCpp: r2(info.ytdCpp + pensionEmployee),
    ytdEi: r2(info.ytdEi + nhf),
    ytdFederalTax: r2(info.ytdFederalTax + paye),
    ytdProvincialTax: r2(info.ytdProvincialTax),

    earningsBreakdown: split.lines,
    adHocEarnings: adHocList,
    otherDeductionLines: others.applied,
    otherDeductionsTotal: others.total,
    deductionShortfall: others.shortfall,
  };
}
