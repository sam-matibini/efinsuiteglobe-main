import { describe, expect, it } from 'vitest';
import type { EmployeePayInfo } from '@/lib/payrollCalculator';
import { calculateNigeriaPayStub, isNigeria, nigeriaProfileFromStatutory } from './nigeriaPayStub';

const info = (over: Partial<EmployeePayInfo> = {}): EmployeePayInfo => ({
  employeeId: 'e1', province: 'LA', payFrequency: 'monthly', annualSalary: 6_000_000,
  regularHours: 0, overtimeHours: 0, vacationHours: 0, sickHours: 0, bonus: 0, commission: 0, otherEarnings: 0,
  td1FederalClaim: 0, td1ProvincialClaim: 0, additionalTaxDeduction: 0,
  ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0, ...over,
});

describe('Nigerian pay slip (NTA 2025, basic/housing/transport/utility structure)', () => {
  it('reproduces the Earthweb payslip correctly: ₦75,000 regular pay', () => {
    // basic 37,500 + housing 18,750 + transport 11,250 + utility 7,500
    // pension 8% × 67,500 = 5,400 (not 8% × 75,000 = 6,000)
    // taxable 900,000 − 64,800 = 835,200 → 35,200 × 15% = 5,280/yr → 440/month
    const s = calculateNigeriaPayStub(info({ annualSalary: 900_000 }), {}, '2026-11-01');
    expect(s.regularEarnings).toBe(75_000);
    expect(s.cppContribution).toBe(5_400);
    expect(s.cppEmployer).toBe(6_750);
    expect(s.federalTax).toBe(440);
    expect(s.eiEmployer).toBe(750);
    expect(s.netPay).toBe(69_160);
  });

  it('₦500,000/month: pension on 90% of regular pay, PAYE on 0/15/18% bands', () => {
    // pensionable 450,000 → 36,000; taxable 6,000,000 − 432,000 = 5,568,000
    // 330,000 + 2,568,000 × 18% = 792,240 → 66,020/month
    const s = calculateNigeriaPayStub(info(), {}, '2026-03-01');
    expect(s.grossPay).toBe(500_000);
    expect(s.cppContribution).toBe(36_000);
    expect(s.cppEmployer).toBe(45_000);
    expect(s.federalTax).toBe(66_020);
    expect(s.provincialTax).toBe(0);
    expect(s.eiPremium).toBe(0);
    expect(s.eiEmployer).toBe(5_000);
    expect(s.netPay).toBe(397_980);
    expect(s.totalEmployerCost).toBe(50_000);
  });

  it('applies rent relief (20% of rent, max ₦500,000)', () => {
    // relief 240,000 → taxable 5,328,000 → 749,040/yr → 62,420/month
    expect(calculateNigeriaPayStub(info(), { annualRent: 1_200_000 }, '2026-03-01').federalTax).toBe(62_420);
    // relief capped at 500,000 → taxable 5,068,000 → 702,240/yr → 58,520/month
    expect(calculateNigeriaPayStub(info(), { annualRent: 10_000_000 }, '2026-03-01').federalTax).toBe(58_520);
  });

  it('NHF is 2.5% of basic for opted-in staff and reduces taxable income', () => {
    // NHF 2.5% × 3,000,000 = 75,000/yr; taxable 5,493,000 → 778,740/yr → 64,895/month
    const s = calculateNigeriaPayStub(info(), { nhfOptIn: true }, '2026-03-01');
    expect(s.eiPremium).toBe(6_250);
    expect(s.federalTax).toBe(64_895);
    expect(calculateNigeriaPayStub(info({ eiExempt: true }), { nhfOptIn: true }, '2026-03-01').eiPremium).toBe(0);
  });

  it('reads the salary as basic pay when the salary basis is "basic"', () => {
    const asBasic = calculateNigeriaPayStub(info({ annualSalary: 3_000_000 }), { salaryBasis: 'basic' }, '2026-03-01');
    const asPackage = calculateNigeriaPayStub(info({ annualSalary: 6_000_000 }), {}, '2026-03-01');
    expect(asBasic.regularEarnings).toBe(500_000);
    expect(asBasic).toEqual(asPackage);
  });

  it('taxes incentive, overtime and bonus as one-off pay outside the pension base', () => {
    // basic 250,000: bonus 10% = 25,000; incentive 5% = 12,500; overtime fixed 30,000 → 67,500 at 18%
    const s = calculateNigeriaPayStub(info({ bonus: 25_000, commission: 12_500, overtimeAmount: 30_000 }), {}, '2026-03-01');
    expect(s.grossPay).toBe(567_500);
    expect(s.overtimeEarnings).toBe(30_000);
    expect(s.commission).toBe(12_500);
    expect(s.cppContribution).toBe(36_000);
    expect(s.federalTax).toBe(78_170); // 66,020 + 12,150
    expect(s.eiEmployer).toBe(5_675);
  });

  it('overtime is not annualised as if it recurred every month', () => {
    const once = calculateNigeriaPayStub(info({ overtimeAmount: 100_000 }), {}, '2026-03-01');
    expect(once.federalTax).toBe(84_020); // 66,020 + 18% × 100,000
  });

  it('honours the pension exemption: no pension and no pension relief', () => {
    // taxable 6,000,000 → 330,000 + 540,000 = 870,000 → 72,500
    const s = calculateNigeriaPayStub(info({ cppExempt: true }), {}, '2026-03-01');
    expect(s.cppContribution).toBe(0);
    expect(s.cppEmployer).toBe(0);
    expect(s.federalTax).toBe(72_500);
  });

  it('a minimum-wage earner pays no PAYE', () => {
    expect(calculateNigeriaPayStub(info({ annualSalary: 840_000 }), {}, '2026-03-01').federalTax).toBe(0);
  });

  it('honours a higher employer pension rate', () => {
    expect(calculateNigeriaPayStub(info(), { employerPensionRate: 12 }, '2026-03-01').cppEmployer).toBe(54_000);
  });

  it('still pays hourly overtime when no overtime amount is given', () => {
    const s = calculateNigeriaPayStub(info({ annualSalary: undefined, hourlyRate: 2_000, regularHours: 160, overtimeHours: 10 }), {}, '2026-03-01');
    expect(s.regularEarnings).toBe(320_000);
    expect(s.overtimeEarnings).toBe(30_000);
  });

  it('net pay equals gross minus the deductions shown', () => {
    const s = calculateNigeriaPayStub(info({ annualSalary: 1_234_567, bonus: 9_876.55 }), { nhfOptIn: true, annualRent: 700_000 }, '2026-03-01');
    expect(s.netPay).toBeCloseTo(s.grossPay - s.cppContribution - s.eiPremium - s.federalTax, 2);
  });
});

describe('statutory profile and country helpers', () => {
  it('reads Nigerian inputs from statutory_profile', () => {
    expect(nigeriaProfileFromStatutory({ annual_rent: '₦1,200,000', nhf_opt_in: 'Yes', salary_basis: 'basic', rsa_number: 'PEN123' }))
      .toEqual({ salaryBasis: 'basic', annualRent: 1_200_000, lifeAssurancePremium: undefined, nhfOptIn: true, employerPensionRate: undefined });
    expect(nigeriaProfileFromStatutory({}).salaryBasis).toBe('package');
    expect(nigeriaProfileFromStatutory({ nhf_number: 'NHF-001' }).nhfOptIn).toBe(true);
    expect(nigeriaProfileFromStatutory(null)).toEqual(expect.objectContaining({ nhfOptIn: undefined }));
  });
  it('recognises Nigeria by code or name', () => {
    expect(isNigeria('NG')).toBe(true);
    expect(isNigeria('Nigeria')).toBe(true);
    expect(isNigeria({ code: 'NG', name: 'Nigeria' })).toBe(true);
    expect(isNigeria('CA')).toBe(false);
    expect(isNigeria(null)).toBe(false);
  });
});
