import { describe, expect, it } from 'vitest';
import { advanceStatuses, allocateRecovery, payrollPolicyFrom, planAdvancesForRun, type AdvanceRecovery, type PayrollAdvance } from './payrollAdvances';
import { calculateNigeriaPayStub } from './nigeriaPayStub';
import type { EmployeePayInfo } from '@/lib/payrollCalculator';

const info = (o: Partial<EmployeePayInfo> = {}): EmployeePayInfo => ({
  employeeId: 'e1', province: 'LA', payFrequency: 'monthly', annualSalary: 900_000, regularHours: 0, overtimeHours: 0, vacationHours: 0, sickHours: 0,
  bonus: 0, commission: 0, otherEarnings: 0, td1FederalClaim: 0, td1ProvincialClaim: 0, additionalTaxDeduction: 0, ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0, ...o,
});
const adv = (id: string, type: PayrollAdvance['advance_type'], amount: number, paid: string, employee = 'e1', extra: Partial<PayrollAdvance> = {}): PayrollAdvance =>
  ({ id, employee_id: employee, advance_type: type, amount, paid_date: paid, reference: `REF-${id}`, ...extra });

describe('Earthweb: weekly overtime advances brought into the monthly payroll', () => {
  const advances = [adv('w1', 'overtime', 10_000, '2026-11-07'), adv('w2', 'overtime', 10_000, '2026-11-14')];
  const plan = planAdvancesForRun(advanceStatuses(advances, []), 'e1', '2026-11-30');

  it('adds the advances to gross and taxes them; pension on them when policy says so', () => {
    expect(plan.overtime).toBe(20_000);
    const s = calculateNigeriaPayStub(info({ advanceOvertime: plan.overtime, pensionableExtra: plan.overtime }), {}, '2026-11-01');
    expect(s.grossPay).toBe(95_000);
    expect(s.overtimeEarnings).toBe(20_000);
    expect(s.cppContribution).toBe(7_000);   // 8% × (67,500 + 20,000)
    expect(s.cppEmployer).toBe(8_750);       // 10% × 87,500
    expect(s.federalTax).toBe(3_200);        // 440 + 15% × (20,000 − 1,600 pension relief)
    expect(s.netPay).toBe(84_800);
    const r = allocateRecovery(plan, s.netPay);
    expect(r.total).toBe(20_000);
    expect(s.netPay - r.total).toBe(64_800);   // cash still to pay at month end
  });

  it('without the policy, overtime advances are taxed but not pensionable', () => {
    const s = calculateNigeriaPayStub(info({ advanceOvertime: 20_000 }), {}, '2026-11-01');
    expect(s.cppContribution).toBe(5_400);
    expect(s.federalTax).toBe(3_440);        // 440 + 15% × 20,000
    expect(s.netPay - allocateRecovery(plan, s.netPay).total).toBe(66_160);
  });

  it('reads the company policy', () => {
    expect(payrollPolicyFrom({ payroll_policy: { overtime_advance_pensionable: true } }).overtimeAdvancePensionable).toBe(true);
    expect(payrollPolicyFrom({ payroll_policy: {} }).overtimeAdvancePensionable).toBe(false);
    expect(payrollPolicyFrom(null).overtimeAdvancePensionable).toBe(false);
  });
});

describe('other advances', () => {
  it('salary advance is not income: tax unchanged, deducted from net', () => {
    const plan = planAdvancesForRun(advanceStatuses([adv('s1', 'salary', 30_000, '2026-11-10')], []), 'e1', '2026-11-30');
    expect(plan.overtime + plan.otherEarnings).toBe(0);
    const s = calculateNigeriaPayStub(info(), {}, '2026-11-01');
    expect(s.federalTax).toBe(440);
    const r = allocateRecovery(plan, s.netPay);
    expect(r.total).toBe(30_000);
    expect(s.netPay - r.total).toBe(39_160);
  });

  it('bonus advance is taxed in the run and not pensionable', () => {
    const plan = planAdvancesForRun(advanceStatuses([adv('b1', 'other_earning', 50_000, '2026-11-20')], []), 'e1', '2026-11-30');
    const s = calculateNigeriaPayStub(info({ advanceOtherEarnings: plan.otherEarnings }), {}, '2026-11-01');
    expect(s.otherEarnings).toBe(50_000);
    expect(s.cppContribution).toBe(5_400);
    expect(s.federalTax).toBe(440 + 7_500);
  });

  it('never takes net pay below zero; the rest carries to the next run', () => {
    const plan = planAdvancesForRun(advanceStatuses([adv('s1', 'salary', 100_000, '2026-11-10')], []), 'e1', '2026-11-30');
    const r = allocateRecovery(plan, 69_160);
    expect(r.total).toBe(69_160);
    expect(r.carriedForward).toBe(30_840);
    // next month: only the balance is outstanding, and nothing is re-added to earnings
    const statuses = advanceStatuses([adv('s1', 'salary', 100_000, '2026-11-10')], [{ advance_id: 's1', pay_run_id: 'nov', amount_recovered: 69_160, earnings_included: false }]);
    expect(statuses[0].state).toBe('part_recovered');
    const dec = planAdvancesForRun(statuses, 'e1', '2026-12-31');
    expect(dec.items[0].outstanding).toBe(30_840);
  });

  it('earnings advances are added to gross only once, even when recovery spans runs', () => {
    const a = [adv('w1', 'overtime', 50_000, '2026-11-07')];
    const recs: AdvanceRecovery[] = [{ advance_id: 'w1', pay_run_id: 'nov', amount_recovered: 20_000, earnings_included: true }];
    const dec = planAdvancesForRun(advanceStatuses(a, recs), 'e1', '2026-12-31');
    expect(dec.overtime).toBe(0);
    expect(dec.items[0]).toMatchObject({ includeEarnings: false, outstanding: 30_000 });
  });

  it('re-processing a run ignores that run’s own recoveries', () => {
    const a = [adv('w1', 'overtime', 10_000, '2026-11-07')];
    const recs: AdvanceRecovery[] = [{ advance_id: 'w1', pay_run_id: 'nov', amount_recovered: 10_000, earnings_included: true }];
    expect(advanceStatuses(a, recs)[0].state).toBe('recovered');
    const again = planAdvancesForRun(advanceStatuses(a, recs, 'nov'), 'e1', '2026-11-30');
    expect(again.overtime).toBe(10_000);
  });

  it('skips cancelled advances, other employees and advances paid after the period', () => {
    const a = [
      adv('x', 'salary', 5_000, '2026-11-05', 'e1', { cancelled_at: '2026-11-06T00:00:00Z' }),
      adv('y', 'salary', 5_000, '2026-11-05', 'e2'),
      adv('z', 'overtime', 5_000, '2026-12-02'),
      adv('ok', 'overtime', 5_000, '2026-11-30'),
    ];
    const plan = planAdvancesForRun(advanceStatuses(a, []), 'e1', '2026-11-30');
    expect(plan.items.map((i) => i.advanceId)).toEqual(['ok']);
  });

  it('recovers the oldest advances first', () => {
    const plan = planAdvancesForRun(advanceStatuses([adv('b', 'salary', 40_000, '2026-11-20'), adv('a', 'salary', 40_000, '2026-11-03')], []), 'e1', '2026-11-30');
    const r = allocateRecovery(plan, 50_000);
    expect(r.lines.map((l) => [l.advanceId, l.amountRecovered])).toEqual([['a', 40_000], ['b', 10_000]]);
  });
});

import { payslipDeductionLines, payslipEarningLines } from './payslipLines';
import { buildNgStatutorySchedules } from './ngStatutorySchedules';
import { buildNgPayrollReport } from './ngPayrollReports';

describe('advances on the payslip, schedules and reports', () => {
  // Earthweb example: ₦75,000 regular + ₦20,000 overtime advances, pensionable.
  const s = calculateNigeriaPayStub(info({ advanceOvertime: 20_000, pensionableExtra: 20_000 }), {}, '2026-11-01');
  const recovery = 20_000;
  const stub = {
    employee_id: 'e1', gross_pay: s.grossPay, regular_earnings: s.regularEarnings, overtime_earnings: s.overtimeEarnings, bonus: 0, commission: 0, other_earnings: 0,
    cpp_contribution: s.cppContribution, cpp_employer: s.cppEmployer, ei_premium: s.eiPremium, ei_employer: s.eiEmployer, federal_tax: s.federalTax, provincial_tax: 0,
    other_deductions: 0, total_deductions: s.totalDeductions + recovery, net_pay: s.netPay - recovery,
    advance_overtime: 20_000, advance_other_earnings: 0, advance_recovery: recovery,
  };

  it('payslip shows the overtime advance as its own line and deducts it as already paid', () => {
    const a = {
      regularEarnings: 75_000, overtimeEarnings: 20_000, grossPay: 95_000, cppContribution: 7_000, eiPremium: 0, federalTax: 3_200, provincialTax: 0,
      totalDeductions: 30_200, netPay: 64_800, ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0, advanceOvertime: 20_000, advanceRecovery: 20_000,
    };
    const earn = payslipEarningLines('NG', a);
    expect(earn.find((l) => l.label === 'Overtime')).toBeUndefined();
    expect(earn.find((l) => l.label.startsWith('Overtime advance'))?.amount).toBe(20_000);
    const ded = payslipDeductionLines('NG', a);
    expect(ded.map((l) => [l.label, l.current])).toEqual([
      ['Pension - Employee (8%)', 7_000],
      ['PAYE Income Tax', 3_200],
      ['Less: Advances Already Paid', 20_000],
    ]);
    expect(a.grossPay - ded.reduce((x, l) => x + l.current, 0)).toBe(a.netPay);
  });

  it('monthly schedule journal balances with a staff-advances credit', () => {
    const sch = buildNgStatutorySchedules({ month: '2026-11', employees: [{ id: 'e1', first_name: 'A', last_name: 'B', province: 'LA' }], stubs: [stub] });
    expect(sch.journal.find((l) => l.account.startsWith('Staff advances'))?.credit).toBe(20_000);
    expect(sch.warnings.some((w) => w.includes('does not balance'))).toBe(false);
  });

  it('accountant journal and register include the recovery', () => {
    const ctx = {
      organization: { name: 'Earthweb' },
      employees: [{ id: 'e1', first_name: 'A', last_name: 'B', province: 'LA' }],
      stubs: [{ ...stub, pay_period_start: '2026-11-01', pay_period_end: '2026-11-30', run_status: 'paid' }],
      period: { from: '2026-11-01', to: '2026-11-30' },
    };
    const j = buildNgPayrollReport('acct-journal', ctx);
    expect(j.tables[0].totals!.debit).toBeCloseTo(j.tables[0].totals!.credit as number, 2);
    const reg = buildNgPayrollReport('acct-register', ctx).tables[0].rows[0];
    expect(reg.advanceRecovery).toBe(20_000);
    expect(reg.net).toBe(64_800);
  });
});
