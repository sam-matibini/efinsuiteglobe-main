import { describe, expect, it } from 'vitest';
import { applyPayslipYtd, nairaInWords, sumPayslipYtd, wholeNumberInWords, ytdRowsFor } from './payslipYtd';
import { payslipEarningLines, payslipYtdTotals } from './payslipLines';

const stub = (end: string, regular: number, extra: Partial<Record<string, number>> = {}, status = 'paid') => ({
  pay_period_end: end, status, regular_earnings: regular, gross_pay: regular + (extra.bonus ?? 0), bonus: extra.bonus ?? 0,
  cpp_contribution: regular * 0.9 * 0.08, federal_tax: extra.tax ?? 0, total_deductions: regular * 0.072 + (extra.tax ?? 0),
  net_pay: regular + (extra.bonus ?? 0) - regular * 0.072 - (extra.tax ?? 0),
});

describe('payslip YTD', () => {
  const rows = [
    stub('2025-12-31', 75_000),             // last year — excluded
    stub('2026-01-31', 75_000),
    stub('2026-06-30', 75_000, { bonus: 15_000, tax: 2_250 }),
    stub('2026-11-30', 75_000, { bonus: 3_750, tax: 1_000 }),
    stub('2026-12-31', 75_000),             // later period — excluded
    stub('2026-10-31', 75_000, {}, 'cancelled'),
  ];
  it('counts only this year, up to this period, not cancelled runs', () => {
    const picked = ytdRowsFor(rows, '2026-11-30');
    expect(picked.map((r) => r.pay_period_end)).toEqual(['2026-01-31', '2026-06-30', '2026-11-30']);
    const ytd = sumPayslipYtd(picked);
    expect(ytd.regularEarnings).toBe(225_000);
    expect(ytd.bonus).toBe(18_750);
    expect(ytd.grossPay).toBe(243_750);
    expect(ytd.federalTax).toBe(3_250);
  });
  it('splits YTD regular pay into basic and allowances on the slip', () => {
    const ytd = sumPayslipYtd(ytdRowsFor(rows, '2026-11-30'));
    const data = applyPayslipYtd({
      regularEarnings: 75_000, overtimeEarnings: 0, bonus: 3_750, grossPay: 78_750, cppContribution: 5_400, eiPremium: 0,
      federalTax: 1_000, provincialTax: 0, totalDeductions: 6_400, netPay: 72_350, ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0,
    }, ytd);
    const lines = payslipEarningLines('NG', data);
    expect(lines.find((l) => l.label === 'Basic Salary')).toEqual({ label: 'Basic Salary', amount: 37_500, ytd: 112_500 });
    expect(lines.find((l) => l.label === 'Bonus')?.ytd).toBe(18_750);
    const totals = payslipYtdTotals('NG', data);
    expect(totals.gross).toBe(243_750);
    expect(totals.net).toBeCloseTo(totals.gross - totals.totalDeductions, 2);
  });
  it('shows a line paid earlier in the year even when nothing is paid this month', () => {
    const data = applyPayslipYtd({
      regularEarnings: 75_000, overtimeEarnings: 0, bonus: 0, grossPay: 75_000, cppContribution: 5_400, eiPremium: 0,
      federalTax: 440, provincialTax: 0, totalDeductions: 5_840, netPay: 69_160, ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0,
    }, sumPayslipYtd([stub('2026-06-30', 75_000, { bonus: 15_000 }), stub('2026-11-30', 75_000)]));
    expect(payslipEarningLines('NG', data).find((l) => l.label === 'Bonus')).toEqual({ label: 'Bonus', amount: 0, ytd: 15_000 });
  });
});

describe('amount in words', () => {
  it.each([
    [78_191.25, 'Seventy-Eight Thousand, One Hundred and Ninety-One Naira, Twenty-Five Kobo Only'],
    [69_160, 'Sixty-Nine Thousand, One Hundred and Sixty Naira Only'],
    [1_000_005, 'One Million and Five Naira Only'],
    [250_000.5, 'Two Hundred and Fifty Thousand Naira, Fifty Kobo Only'],
    [0, 'Zero Naira Only'],
  ])('%s', (n, words) => expect(nairaInWords(n)).toBe(words));
  it('handles large numbers', () => {
    expect(wholeNumberInWords(12_345_678)).toBe('Twelve Million, Three Hundred and Forty-Five Thousand, Six Hundred and Seventy-Eight');
  });
});
