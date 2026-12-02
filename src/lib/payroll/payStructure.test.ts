import { describe, expect, it } from 'vitest';
import type { EmployeePayInfo } from '@/lib/payrollCalculator';
import { calculateNigeriaPayStub } from './nigeriaPayStub';
import {
  applyOtherDeductions,
  companyPayStructure,
  employeePayStructure,
  resolvePayStructure,
  splitByStructure,
  STANDARD_NG_STRUCTURE,
  structureLineLabel,
  structureMultiple,
} from './payStructure';

const info = (over: Partial<EmployeePayInfo> = {}): EmployeePayInfo => ({
  employeeId: 'e1', province: 'LA', payFrequency: 'monthly', annualSalary: 6_000_000,
  regularHours: 0, overtimeHours: 0, vacationHours: 0, sickHours: 0, bonus: 0, commission: 0, otherEarnings: 0,
  td1FederalClaim: 0, td1ProvincialClaim: 0, additionalTaxDeduction: 0,
  ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0, ...over,
});

const EARTHWEB_POLICY = {
  overtime_advance_pensionable: true,
  pay_structure: {
    earnings: [
      { key: 'basic', label: 'Basic Salary', pctOfBasic: 100, pensionable: true },
      { key: 'housing', label: 'Housing Allowance', pctOfBasic: 50, pensionable: true },
      { key: 'transport', label: 'Transport Allowance', pctOfBasic: 30, pensionable: true },
      { key: 'utility', label: 'Utility/Other Allowance', pctOfBasic: 20, pensionable: false },
    ],
  },
};

describe('pay structure (% of basic)', () => {
  it('Earthweb: basic 100%, housing 50%, transport 30%, utility 20% of basic', () => {
    const s = companyPayStructure(EARTHWEB_POLICY)!;
    expect(structureMultiple(s)).toBe(2);
    const split = splitByStructure(75_000, s);
    expect(split.lines.map((l) => l.amount)).toEqual([37_500, 18_750, 11_250, 7_500]);
    expect(split.pensionable).toBe(67_500);
    expect(structureLineLabel(split.lines[1])).toBe('Housing Allowance (50% of basic)');
    expect(structureLineLabel(split.lines[0])).toBe('Basic Salary');
  });

  it('basic, housing and transport are always pensionable (PRA 2014 s.4)', () => {
    const s = companyPayStructure({ pay_structure: { earnings: [
      { key: 'basic', label: 'Basic', pctOfBasic: 100, pensionable: false },
      { key: 'housing', label: 'Housing', pctOfBasic: 50, pensionable: false },
    ] } })!;
    expect(s.earnings.every((l) => l.pensionable)).toBe(true);
  });

  it('a custom pensionable allowance widens the pension base', () => {
    const s = { earnings: [
      ...STANDARD_NG_STRUCTURE.earnings.slice(0, 3),
      { key: 'utility', label: 'Utility/Other Allowance', pctOfBasic: 10, pensionable: false },
      { key: 'meal', label: 'Meal Allowance', pctOfBasic: 10, pensionable: true },
    ] };
    const stub = calculateNigeriaPayStub(info({ payStructure: s }), {}, '2026-03-01');
    expect(stub.earningsBreakdown!.map((l) => l.amount)).toEqual([250_000, 125_000, 75_000, 25_000, 25_000]);
    expect(stub.cppContribution).toBe(38_000); // 8% × 475,000
    expect(stub.cppEmployer).toBe(47_500);
  });

  it('salary basis "basic" multiplies by the structure', () => {
    const stub = calculateNigeriaPayStub(info({ annualSalary: 3_000_000 }), { salaryBasis: 'basic' }, '2026-03-01');
    expect(stub.regularEarnings).toBe(500_000);
  });

  it('employee override beats company default; legacy % of salary converts by ratio', () => {
    const legacy = { items: [
      { id: 'a', description: 'Basic Salary', kind: 'earning', ratePct: 100, system_key: 'basic' },
      { id: 'b', description: 'Housing', kind: 'earning', ratePct: 50, system_key: 'housing' },
      { id: 'c', description: 'Transport', kind: 'earning', ratePct: 30, system_key: 'transport' },
      { id: 'd', description: 'Utility', kind: 'earning', ratePct: 20, system_key: 'utility' },
      { id: 'p', description: 'Pension', kind: 'deduction', ratePct: 10, system_key: 'pension' },
    ] };
    expect(employeePayStructure(legacy).earnings!.map((l) => l.pctOfBasic)).toEqual([100, 50, 30, 20]);
    // Legacy structures never override on their own.
    expect(resolvePayStructure(legacy, EARTHWEB_POLICY).source).toBe('company');
    expect(resolvePayStructure(null, null).source).toBe('standard');
    const own = { basis: 'pct_of_basic', overrideEarnings: true, earnings: [
      { key: 'basic', label: 'Basic Salary', pctOfBasic: 100, pensionable: true },
      { key: 'housing', label: 'Housing Allowance', pctOfBasic: 60, pensionable: true },
    ], deductions: [{ key: 'x', type: 'cooperative', mode: 'amount', value: 5000 }] };
    const r = resolvePayStructure(own, EARTHWEB_POLICY);
    expect(r.source).toBe('employee');
    expect(r.deductions).toHaveLength(1);
  });
});

describe('ad hoc earnings (taxable) and other deductions', () => {
  it('ad hoc earning is taxed at the marginal rate, not pensionable by default', () => {
    // ₦500k/month: base PAYE 66,020; ₦50,000 ad hoc at 18% = 9,000
    const s = calculateNigeriaPayStub(info({ adHocEarnings: [{ label: 'Hazard Allowance', amount: 50_000 }] }), {}, '2026-03-01');
    expect(s.grossPay).toBe(550_000);
    expect(s.otherEarnings).toBe(50_000);
    expect(s.cppContribution).toBe(36_000);
    expect(s.federalTax).toBe(75_020);
    expect(s.netPay).toBe(438_980);
    expect(s.adHocEarnings).toEqual([{ label: 'Hazard Allowance', amount: 50_000, pensionable: false }]);
  });

  it('pensionable ad hoc earning: pension on it, and the pension relieves its tax', () => {
    // pension +4,000 (8%), employer +5,000 (10%); PAYE +18% × 46,000 = 8,280
    const s = calculateNigeriaPayStub(info({ adHocEarnings: [{ label: 'Special Duty', amount: 50_000, pensionable: true }] }), {}, '2026-03-01');
    expect(s.cppContribution).toBe(40_000);
    expect(s.cppEmployer).toBe(50_000);
    expect(s.federalTax).toBe(74_300);
    expect(s.netPay).toBe(435_700);
  });

  it('salary advance, OT and recurring deductions come off net pay after PAYE and pension', () => {
    const s = calculateNigeriaPayStub(info({
      recurringDeductions: [{ key: 'c', type: 'cooperative', mode: 'percent', value: 5 }], // 5% of 250,000 basic
      runDeductions: [
        { type: 'salary_advance', label: 'Salary Advance', amount: 20_000 },
        { type: 'overtime', label: 'Overtime (OT) Recovery', amount: 7_500 },
      ],
    }), {}, '2026-03-01');
    expect(s.federalTax).toBe(66_020); // PAYE is not reduced by post-tax deductions
    expect(s.otherDeductionLines!.map((d) => [d.label, d.amount])).toEqual([
      ['Cooperative Contribution', 12_500], ['Salary Advance', 20_000], ['Overtime (OT) Recovery', 7_500],
    ]);
    expect(s.otherDeductionsTotal).toBe(40_000);
    expect(s.totalDeductions).toBe(142_020);
    expect(s.netPay).toBe(357_980);
  });

  it('deductions never take net pay below zero', () => {
    const r = applyOtherDeductions(100, [
      { type: 'loan', label: 'Loan', amount: 80 },
      { type: 'fine', label: 'Fine', amount: 50 },
    ]);
    expect(r.applied.map((d) => d.amount)).toEqual([80, 20]);
    expect(r.shortfall).toBe(30);
    const s = calculateNigeriaPayStub(info({ runDeductions: [{ type: 'loan', label: 'Loan', amount: 1_000_000 }] }), {}, '2026-03-01');
    expect(s.netPay).toBe(0);
    expect(s.deductionShortfall).toBe(602_020);
  });
});

describe('salary basis: company default (Earthweb records annual basic pay)', () => {
  it('Zainab: ₦480,000 annual basic → ₦40,000 basic, ₦80,000 regular pay a month', async () => {
    const { nigeriaProfileFromStatutory } = await import('./nigeriaPayStub');
    const policy = { ...EARTHWEB_POLICY, salary_basis: 'basic' };
    const profile = nigeriaProfileFromStatutory({}, policy);
    expect(profile.salaryBasis).toBe('basic');
    const s = calculateNigeriaPayStub(info({ annualSalary: 480_000, payStructure: companyPayStructure(policy)! }), profile, '2026-11-01');
    expect(s.earningsBreakdown!.map((l) => l.amount)).toEqual([40_000, 20_000, 12_000, 8_000]);
    expect(s.grossPay).toBe(80_000);
    expect(s.cppContribution).toBe(5_760); // 8% × 72,000
  });

  it("an employee's own salary_basis still wins; no policy keeps the old default", async () => {
    const { nigeriaProfileFromStatutory } = await import('./nigeriaPayStub');
    // "package" saved as the screen's old default doesn't override the company…
    expect(nigeriaProfileFromStatutory({ salary_basis: 'package' }, { salary_basis: 'basic' }).salaryBasis).toBe('basic');
    // …but one picked on purpose does.
    expect(nigeriaProfileFromStatutory({ salary_basis: 'package', salary_basis_explicit: true }, { salary_basis: 'basic' }).salaryBasis).toBe('package');
    expect(nigeriaProfileFromStatutory({}, null).salaryBasis).toBe('package');
  });
});

describe('Earthweb defaults apply without the database migrations', () => {
  it('recognises Earthweb by name and fills in salary basis, structure and OT pension', async () => {
    const { effectivePayrollPolicy, isEarthweb } = await import('./companyPayrollPolicy');
    const { nigeriaProfileFromStatutory } = await import('./nigeriaPayStub');
    const org = { name: 'Earthweb', legal_name: 'Earthweb Security and Intelligence Network Ltd', payroll_policy: {} };
    expect(isEarthweb(org)).toBe(true);
    const policy = effectivePayrollPolicy(org);
    // Zainab: saved with the old default, annual 480,000
    const profile = nigeriaProfileFromStatutory({ salary_basis: 'package' }, policy);
    const s = calculateNigeriaPayStub(info({ annualSalary: 480_000, payStructure: resolvePayStructure(null, policy).structure }), profile, '2026-11-01');
    expect(s.earningsBreakdown![0].amount).toBe(40_000);
    expect(s.grossPay).toBe(80_000);
    expect(resolvePayStructure(null, policy).source).toBe('company');
    expect(policy.overtime_advance_pensionable).toBe(true);
    // Stored values win; other companies are untouched.
    expect(effectivePayrollPolicy({ ...org, payroll_policy: { salary_basis: 'package' } }).salary_basis).toBe('package');
    expect(effectivePayrollPolicy({ name: 'Acme Ltd', payroll_policy: {} })).toEqual({});
  });
});
