import { describe, expect, it } from 'vitest';
import { buildNgPayrollReport, NG_PAYROLL_REPORTS, type NgReportContext, type NgReportEmployee, type NgReportStub } from './ngPayrollReports';
import { calculateNigeriaPayStub } from './nigeriaPayStub';

const emp = (id: string, first: string, state: string, dept: string, hire: string, sp: Record<string, unknown> = {}): NgReportEmployee => ({
  id, employee_number: `E${id}`, first_name: first, last_name: 'Test', province: state, department: dept, job_title: 'Officer',
  hire_date: hire, termination_date: null, status: 'active', nin: '12345678901',
  statutory_profile: { tax_id: `TIN-${id}`, rsa_number: `PEN${id}`, pension_fund_administrator: id === '3' ? 'ARM Pension' : 'Stanbic IBTC Pension', ...sp },
});
const employees = [
  emp('1', 'Ada', 'LA', 'Operations', '2024-01-01', { annual_rent: 1_200_000 }),
  emp('2', 'Musa', 'FC', 'Finance', '2025-06-01'),
  emp('3', 'Ngozi', 'LA', 'Operations', '2026-11-03'),
];
const salary: Record<string, number> = { '1': 6_000_000, '2': 900_000, '3': 2_400_000 };
const stub = (id: string, month: string, extra: { bonus?: number } = {}): NgReportStub => {
  const e = employees.find((x) => x.id === id)!;
  const c = calculateNigeriaPayStub({ employeeId: id, province: e.province!, payFrequency: 'monthly', annualSalary: salary[id], regularHours: 0, overtimeHours: 0, vacationHours: 0, sickHours: 0, bonus: extra.bonus ?? 0, commission: 0, otherEarnings: 0, td1FederalClaim: 0, td1ProvincialClaim: 0, additionalTaxDeduction: 0, ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0 },
    { annualRent: Number((e.statutory_profile as Record<string, unknown>).annual_rent) || undefined }, `${month}-01`);
  const end = `${month}-${month === '2026-11' ? '30' : '31'}`;
  return { employee_id: id, pay_period_start: `${month}-01`, pay_period_end: end, pay_date: `${month}-25`, run_status: 'paid',
    regular_earnings: c.regularEarnings, overtime_earnings: c.overtimeEarnings, bonus: c.bonus, commission: c.commission, other_earnings: 0, vacation_pay: 0,
    gross_pay: c.grossPay, cpp_contribution: c.cppContribution, cpp_employer: c.cppEmployer, ei_premium: c.eiPremium, ei_employer: c.eiEmployer,
    federal_tax: c.federalTax, provincial_tax: 0, other_deductions: 0, total_deductions: c.totalDeductions, net_pay: c.netPay };
};
const stubs = [stub('1', '2026-10'), stub('2', '2026-10'), stub('1', '2026-11', { bonus: 100_000 }), stub('2', '2026-11'), stub('3', '2026-11')];
const ctx = (from: string, to: string): NgReportContext => ({ organization: { name: 'Earthweb Ltd' }, employees, stubs, period: { from, to } });
const NOV = ctx('2026-11-01', '2026-11-30');
const YEAR = ctx('2026-01-01', '2026-12-31');
const novStubs = stubs.filter((s) => s.pay_period_end.startsWith('2026-11'));
const sum = (k: keyof NgReportStub, ss = novStubs) => Math.round(ss.reduce((a, s) => a + Number(s[k] || 0), 0) * 100) / 100;

describe('every Nigerian payroll report', () => {
  it.each(NG_PAYROLL_REPORTS.map((r) => [r.group, r.id]))('%s / %s builds with no NaN', (_g, id) => {
    const r = buildNgPayrollReport(id, id.includes('variance') || id === 'sirs-monthly-paye' || id === 'pencom-monthly' ? NOV : YEAR);
    expect(r.tables.length).toBeGreaterThan(0);
    for (const t of r.tables) for (const row of [...t.rows, t.totals ?? {}]) for (const v of Object.values(row)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    expect(r.legalBasis).toBeTruthy();
  });
});

describe('SIRS', () => {
  it('monthly schedule splits PAYE by State IRS and totals agree with the pay slips', () => {
    const r = buildNgPayrollReport('sirs-monthly-paye', NOV);
    const summary = r.tables[0];
    expect(summary.rows.map((x) => x.authority)).toEqual(['FCT Internal Revenue Service', 'Lagos State Internal Revenue Service']);
    expect(summary.totals!.paye).toBe(sum('federal_tax'));
    const lagos = r.tables.find((t) => t.title === 'Lagos State Internal Revenue Service')!;
    expect(lagos.rows).toHaveLength(2);
    const ada = lagos.rows.find((x) => String(x.name).startsWith('Test, Ada'))!;
    expect(ada.rent).toBe(20_000); // 20% × 1.2m = 240k / 12
    expect(r.periodLabel).toBe('Nov 2026');
  });
  it('annual return counts months and sums the year', () => {
    const r = buildNgPayrollReport('sirs-annual-return', YEAR);
    const ada = r.tables.flatMap((t) => t.rows).find((x) => String(x.name).startsWith('Test, Ada'))!;
    expect(ada.months).toBe(2);
    expect(ada.gross).toBe(sum('gross_pay', stubs.filter((s) => s.employee_id === '1')));
    expect(ada.rent).toBe(40_000);
    expect(r.periodLabel).toBe('Year ended 31 December 2026');
  });
  it('tax card shows cumulative PAYE', () => {
    const r = buildNgPayrollReport('sirs-tax-cards', YEAR);
    const card = r.tables.find((t) => String(t.title).startsWith('Test, Ada'))!;
    const nov = card.rows.find((x) => x.month === 'Nov 2026')!;
    expect(nov.cumPaye).toBe(sum('federal_tax', stubs.filter((s) => s.employee_id === '1')));
  });
});

describe('PenCom', () => {
  it('monthly schedule: 8% and 10% of basic + housing + transport, summary agrees with detail', () => {
    const r = buildNgPayrollReport('pencom-monthly', NOV);
    const summary = r.tables[0];
    expect(summary.totals!.ee).toBe(sum('cpp_contribution'));
    expect(summary.totals!.er).toBe(sum('cpp_employer'));
    const ada = r.tables.flatMap((t) => t.rows).find((x) => String(x.name).startsWith('Test, Ada'))!;
    expect(ada.pensionable).toBe(450_000);
    expect(ada.ee).toBe(36_000);
    expect(ada.er).toBe(45_000);
    expect(ada.rsaPin).toBe('PEN1');
  });
  it('group life: 3 × annual total emolument for staff paid in the last month', () => {
    const r = buildNgPayrollReport('pencom-group-life', YEAR);
    const ada = r.tables[0].rows.find((x) => String(x.name).startsWith('Test, Ada'))!;
    expect(ada.annual).toBe(6_000_000);
    expect(ada.cover).toBe(18_000_000);
    expect(r.tables[0].rows).toHaveLength(3);
  });
  it('flags missing RSA PINs', () => {
    const c = { ...NOV, employees: employees.map((e) => (e.id === '2' ? { ...e, statutory_profile: {} } : e)) };
    expect(buildNgPayrollReport('pencom-monthly', c).warnings.join(' ')).toMatch(/no RSA PIN/);
  });
});

describe('External accountant', () => {
  it('journal balances for every month', () => {
    const r = buildNgPayrollReport('acct-journal', YEAR);
    for (const t of r.tables) expect(t.totals!.debit).toBeCloseTo(t.totals!.credit as number, 2);
    expect(r.warnings.filter((w) => w.includes('do not agree'))).toEqual([]);
  });
  it('register gross = components; net = gross − deductions', () => {
    const r = buildNgPayrollReport('acct-register', NOV);
    for (const row of r.tables[0].rows) {
      const parts = ['basic', 'housing', 'transport', 'utility', 'adHoc'].reduce((a, k) => a + (row[k] as number), 0);
      expect(parts).toBeCloseTo(row.gross as number, 1);
      expect((row.gross as number) - (row.pensionEE as number) - (row.nhf as number) - (row.paye as number) - (row.otherDed as number)).toBeCloseTo(row.net as number, 1);
    }
  });
  it('accruals give PAYE due on the 10th of the next month', () => {
    const r = buildNgPayrollReport('acct-accruals', ctx('2026-11-01', '2026-11-30'));
    expect(r.tables[0].rows[0].payeDue).toBe('2026-12-10');
    expect(r.tables[0].rows[0].paye).toBe(sum('federal_tax'));
  });
  it('staff cost note totals gross + employer pension + NSITF', () => {
    const r = buildNgPayrollReport('acct-staff-costs', YEAR);
    expect(r.tables[0].totals!.amount).toBeCloseTo(sum('gross_pay', stubs) + sum('cpp_employer', stubs) + sum('ei_employer', stubs), 1);
    expect(r.tables[3].totals!.headcount).toBe(3);
  });
});

describe('Management', () => {
  it('variance flags the new starter and the bonus month', () => {
    const r = buildNgPayrollReport('mgmt-variance', NOV);
    const rows = r.tables[0].rows;
    expect(rows.find((x) => String(x.name).startsWith('Test, Ngozi'))!.status).toBe('New');
    expect(rows.find((x) => String(x.name).startsWith('Test, Ada'))!.status).toBe('Review (≥10%)');
    expect(rows.find((x) => String(x.name).startsWith('Test, Musa'))!.status).toBe('No change');
  });
  it('headcount counts joiners and closing staff', () => {
    const r = buildNgPayrollReport('mgmt-headcount', ctx('2026-10-01', '2026-11-30'));
    expect(r.tables[0].rows.map((x) => [x.month, x.opening, x.joiners, x.closing, x.paid])).toEqual([['Oct 2026', 2, 0, 2, 2], ['Nov 2026', 2, 1, 3, 3]]);
  });
  it('department shares add to 100%', () => {
    const r = buildNgPayrollReport('mgmt-departments', NOV);
    expect(r.tables[0].totals!.share).toBeCloseTo(100, 1);
  });
});
