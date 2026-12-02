import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildPayRunRegister, ngPeriodLabel, ngRegisterAmounts, NG_REGISTER_COLUMNS, type RegisterStub } from './payRunRegister';

const run = { pay_period_start: '2026-11-01', pay_period_end: '2026-11-30', pay_date: '2026-11-28', total_gross: 155_000, total_deductions: 0, total_net: 0 };
const zainab: RegisterStub = {
  employee: { first_name: 'Zainab', last_name: 'Abdulazeez', employee_number: 'EMP0056', department: 'Finance' },
  regular_hours: 173.33, regular_earnings: 80_000, gross_pay: 80_000,
  cpp_contribution: 5_760, ei_premium: 0, federal_tax: 1_136, provincial_tax: 0,
  other_deductions: 0, total_deductions: 6_896, net_pay: 73_104, cpp_employer: 7_200, ei_employer: 800,
};
const pelumi: RegisterStub = {
  employee: { first_name: 'Pelumi', last_name: 'Adebayo', employee_number: 'EMP0016', department: 'Finance' },
  regular_earnings: 75_000, gross_pay: 75_000, cpp_contribution: 5_400, federal_tax: 440,
  other_deductions: 2_000, total_deductions: 7_840, net_pay: 67_160, cpp_employer: 6_750, ei_employer: 750,
};

describe('pay run register: Nigeria', () => {
  it('uses Nigerian headers — no CPP, EI, federal/provincial tax or hours', () => {
    const { workbook, filename } = buildPayRunRegister('NG', [zainab, pelumi], run, 'Earthweb Security and Intelligence Network Ltd');
    expect(filename).toBe('Payroll_Register_November_2026.xlsx');
    expect(workbook.SheetNames).toEqual(['Payroll Register', 'Statutory Remittances']);
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets['Payroll Register'], { header: 1 });
    expect(rows[0][0]).toBe('Earthweb Security and Intelligence Network Ltd');
    expect(rows[1][0]).toBe('Payroll Register – November 2026');
    const header = rows[4] as string[];
    expect(header).toEqual([...NG_REGISTER_COLUMNS]);
    const joined = header.join('|');
    for (const bad of ['CPP', 'EI', 'Federal', 'Provincial', 'Hours', 'Vacation']) expect(joined).not.toContain(bad);
    // Sorted by Staff ID: EMP0016 then EMP0056
    expect(rows[5][1]).toBe('EMP0016');
    const z = rows[6];
    const col = (h: string) => header.indexOf(h);
    expect(z[col('Basic Salary')]).toBe(40_000);
    expect(z[col('Housing Allowance')]).toBe(20_000);
    expect(z[col('Pension – Employee (8%)')]).toBe(5_760);
    expect(z[col('PAYE')]).toBe(1_136);
    expect(z[col('Net Pay')]).toBe(73_104);
    expect(z[col('Total Employer Cost')]).toBe(8_000);
    const total = rows[7];
    expect(total[2]).toBe('TOTAL');
    expect(total[col('Gross Pay')]).toBe(155_000);
    expect(total[col('Other Deductions')]).toBe(2_000);
    const remit = XLSX.utils.sheet_to_json<(string | number)[]>(workbook.Sheets['Statutory Remittances'], { header: 1 });
    expect(remit.find((r) => r[0] === 'PAYE (employees’ income tax)')?.[1]).toBe(1_576);
    expect(remit.find((r) => r[0] === 'Pension – total')?.[1]).toBe(25_110);
  });

  it('other deductions are whatever is beyond pension, NHF, PAYE and advances', () => {
    const a = ngRegisterAmounts({ ...pelumi, advance_recovery: 1_000, total_deductions: 8_840 });
    const at = (h: string) => a[NG_REGISTER_COLUMNS.indexOf(h as (typeof NG_REGISTER_COLUMNS)[number]) - 4];
    expect(at('Other Deductions')).toBe(2_000);
    expect(at('Advances Recovered')).toBe(1_000);
  });

  it('period labels', () => {
    expect(ngPeriodLabel('2026-11-01', '2026-11-30')).toBe('November 2026');
    expect(ngPeriodLabel('2026-11-01', '2026-11-15')).toBe('01 Nov 2026 – 15 Nov 2026');
  });

  it('other countries keep the existing layout', () => {
    const { workbook } = buildPayRunRegister('CA', [zainab], run);
    const header = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Pay Run'], { header: 1 })[0];
    expect(header).toContain('CPP');
    expect(header).toContain('Provincial Tax');
  });
});
