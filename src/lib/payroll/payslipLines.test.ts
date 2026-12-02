import { describe, expect, it } from 'vitest';
import { payslipDeductionLines, payslipEarningLines, payslipEmployerLines, payslipExcelRow } from './payslipLines';
import { resolveCountryCode, firstCountryCode } from './countryCode';
import { nigeriaEntryAmounts } from './nigeriaPayRunAmounts';
import { alignToPayslip } from '@/lib/ngTax/integration';
import type { NgCalculationResult } from '@/lib/ngTax/types';

const stub = {
  regularEarnings: 75_000, overtimeEarnings: 5_000, bonus: 3_750, commission: 1_875, otherEarnings: 0, vacationPay: 0,
  grossPay: 85_625, cppContribution: 5_400, eiPremium: 0, federalTax: 0, provincialTax: 0, totalDeductions: 5_400, netPay: 80_225,
  ytdGross: 835_625, ytdCpp: 59_400, ytdEi: 0, ytdFederalTax: 4_400, ytdProvincialTax: 0, employerPension: 6_750, employerSocial: 856.25,
};

describe('payslip lines', () => {
  it('Nigeria: basic/housing/transport/utility, incentive, overtime, bonus — no hours', () => {
    expect(payslipEarningLines('NG', stub)).toEqual([
      { label: 'Basic Salary', amount: 37_500 },
      { label: 'Housing Allowance (50% of basic)', amount: 18_750 },
      { label: 'Transport Allowance (30% of basic)', amount: 11_250 },
      { label: 'Utility/Other Allowance (20% of basic)', amount: 7_500 },
      { label: 'Incentive', amount: 1_875 },
      { label: 'Overtime', amount: 5_000 },
      { label: 'Bonus', amount: 3_750 },
    ]);
  });
  it('Nigeria: pension and PAYE, never CPP / EI / federal tax', () => {
    const labels = payslipDeductionLines('NG', stub).map((l) => l.label);
    expect(labels).toEqual(['Pension - Employee (8%)', 'PAYE Income Tax']);
    expect(labels.join(' ')).not.toMatch(/CPP|EI|Federal/);
    expect(payslipEmployerLines('NG', stub).map((l) => l.label)).toEqual(['Pension - Employer (10%)', 'NSITF (1% of gross)']);
  });
  it('Canada keeps CPP / EI labels', () => {
    const ca = payslipDeductionLines('CA', { ...stub, eiPremium: 100, federalTax: 50, provincialTax: 20 }).map((l) => l.label);
    expect(ca.join(' ')).toMatch(/CPP/);
    expect(payslipEmployerLines('CA', stub)).toEqual([]);
  });
  it('Excel row uses Nigerian column names', () => {
    const row = payslipExcelRow('NG', stub);
    expect(row['Basic Salary']).toBe(37_500);
    expect(row['PAYE Income Tax']).toBe(0);
    expect(row['YTD Pension - Employee (8%)']).toBe(59_400);
    expect(Object.keys(row).some((k) => /CPP|Federal/.test(k))).toBe(false);
  });
});

describe('country resolution', () => {
  it('reads codes, names and objects', () => {
    expect(resolveCountryCode('NG')).toBe('NG');
    expect(resolveCountryCode('Nigeria')).toBe('NG');
    expect(resolveCountryCode({ code: 'NG' })).toBe('NG');
    expect(resolveCountryCode('Narnia')).toBe('CA');
    expect(firstCountryCode([undefined, '', 'Nigeria'])).toBe('NG');
  });
});

describe('pay-run preview amounts', () => {
  it('resolves % of basic and fixed ad hoc pay for the period', () => {
    const r = nigeriaEntryAmounts(
      { id: 'e', employee_number: '1', first_name: 'A', last_name: 'B', pay_frequency: 'monthly', annual_salary: 900_000, hourly_rate: null },
      { selected: true, regularHours: 0, incentive: { mode: 'percent', value: 5 }, overtime: { mode: 'amount', value: 5_000 }, bonusAdHoc: { mode: 'percent', value: 10 } },
      '2026-11-30',
    );
    expect(r.parts.basic).toBe(37_500);
    expect([r.incentive, r.overtime, r.bonus]).toEqual([1_875, 5_000, 3_750]);
    expect(r.estimate.grossPay).toBe(85_625);
    expect(r.estimate.cppContribution).toBe(5_400);
  });
});

describe('tax ledger uses payslip PAYE', () => {
  const base = { tax_amount: 1000, journal_template: { amount: 1000, debit_account_code: null, credit_account_code: null, memo: '' }, breakdown: { steps: [] } } as unknown as NgCalculationResult;
  it('replaces the amount when the payslip differs', () => {
    const r = alignToPayslip(base, 1234.567);
    expect(r.tax_amount).toBe(1234.57);
    expect(r.journal_template.amount).toBe(1234.57);
  });
  it('leaves matching or missing amounts alone', () => {
    expect(alignToPayslip(base, 1000)).toBe(base);
    expect(alignToPayslip(base, undefined)).toBe(base);
  });
});

describe('payslip: structure, ad hoc earnings and other deductions', () => {
  const base = {
    regularEarnings: 500_000, overtimeEarnings: 0, grossPay: 550_000,
    cppContribution: 36_000, eiPremium: 0, federalTax: 75_020, provincialTax: 0,
    otherDeductions: 27_500, totalDeductions: 138_520, netPay: 411_480,
    otherEarnings: 50_000,
    ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0,
  };

  it('itemises ad hoc earnings and deductions, only when the employee has them', async () => {
    const { payslipEarningLines, payslipDeductionLines, payslipDetailFromStub } = await import('./payslipLines');
    const detail = payslipDetailFromStub({
      earnings_breakdown: [
        { key: 'basic', label: 'Basic Salary', pct_of_basic: 100, amount: 250_000 },
        { key: 'housing', label: 'Housing Allowance', pct_of_basic: 50, amount: 125_000 },
        { key: 'transport', label: 'Transport Allowance', pct_of_basic: 30, amount: 75_000 },
        { key: 'utility', label: 'Utility/Other Allowance', pct_of_basic: 20, amount: 50_000 },
      ],
      ad_hoc_earnings: [{ label: 'Hazard Allowance', amount: 50_000, pensionable: false }],
      deduction_details: [
        { type: 'salary_advance', label: 'Salary Advance', amount: 20_000 },
        { type: 'overtime', label: 'Overtime (OT) Recovery', amount: 7_500 },
      ],
    });
    const earnings = payslipEarningLines('NG', { ...base, ...detail });
    expect(earnings.map((l) => [l.label, l.amount])).toEqual([
      ['Basic Salary', 250_000],
      ['Housing Allowance (50% of basic)', 125_000],
      ['Transport Allowance (30% of basic)', 75_000],
      ['Utility/Other Allowance (20% of basic)', 50_000],
      ['Hazard Allowance', 50_000],
    ]);
    const deductions = payslipDeductionLines('NG', { ...base, ...detail });
    expect(deductions.map((l) => [l.label, l.current])).toEqual([
      ['Pension - Employee (8%)', 36_000],
      ['PAYE Income Tax', 75_020],
      ['Salary Advance', 20_000],
      ['Overtime (OT) Recovery', 7_500],
    ]);
    // An employee with none of these gets the plain slip.
    const plain = payslipDeductionLines('NG', { ...base, otherDeductions: 0, otherEarnings: 0 });
    expect(plain.map((l) => l.label)).toEqual(['Pension - Employee (8%)', 'PAYE Income Tax']);
  });

  it('YTD per structure line, ad hoc earning and deduction', async () => {
    const { sumPayslipYtd, applyPayslipYtd } = await import('./payslipYtd');
    const { payslipEarningLines, payslipDeductionLines } = await import('./payslipLines');
    const ytd = sumPayslipYtd([
      { regular_earnings: 500_000, other_earnings: 0, other_deductions: 0 }, // older stub: standard split
      {
        regular_earnings: 500_000, other_earnings: 50_000, other_deductions: 20_000,
        ad_hoc_earnings: [{ label: 'Hazard Allowance', amount: 50_000 }],
        deduction_details: [{ type: 'salary_advance', label: 'Salary Advance', amount: 20_000 }],
      },
    ]);
    expect(ytd.structure.basic.amount).toBe(500_000);
    expect(ytd.adHoc['Hazard Allowance']).toBe(50_000);
    const data = applyPayslipYtd({ ...base, otherEarnings: 0, otherDeductions: 0 }, ytd);
    const e = payslipEarningLines('NG', data);
    expect(e.find((l) => l.label === 'Hazard Allowance')).toEqual({ label: 'Hazard Allowance', amount: 0, ytd: 50_000 });
    const d = payslipDeductionLines('NG', data);
    expect(d.find((l) => l.label === 'Salary Advance')).toEqual({ label: 'Salary Advance', current: 0, ytd: 20_000 });
    expect(d.find((l) => l.label === 'Other Deductions')).toBeUndefined();
  });
});
