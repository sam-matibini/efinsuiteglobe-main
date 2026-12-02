/**
 * Payslip lines with country-correct labels, shared by the on-screen pay
 * stubs and their Excel exports (the PDF generator draws the same lines).
 *
 * Nigeria: regular pay is shown as basic / housing / transport / utility,
 * incentive / overtime / bonus are separate earnings, and deductions are
 * Pension (8%), NHF and PAYE — never CPP, EI or federal tax.
 */
import { getPayrollPdfConfig } from '@/lib/payroll/slipFieldMapping';
import { splitNigeriaRegular } from '@/lib/payroll/nigeriaEarnings';

export interface PayslipAmounts {
  regularEarnings: number;
  regularHours?: number;
  overtimeEarnings: number;
  overtimeHours?: number;
  vacationPay?: number;
  bonus?: number;
  commission?: number;
  otherEarnings?: number;
  grossPay: number;
  cppContribution: number;
  eiPremium: number;
  federalTax: number;
  provincialTax: number;
  otherDeductions?: number;
  totalDeductions: number;
  netPay: number;
  ytdGross: number;
  ytdCpp: number;
  ytdEi: number;
  ytdFederalTax: number;
  ytdProvincialTax: number;
  employerPension?: number;
  employerSocial?: number;
  /** Earnings YTD per line (summed from this year's stubs). Omitted → no YTD per line. */
  ytdEarnings?: {
    regularEarnings: number;
    overtimeEarnings: number;
    vacationPay: number;
    bonus: number;
    commission: number;
    otherEarnings: number;
    advanceOvertime?: number;
    advanceOtherEarnings?: number;
  };
  /** Advances paid during the period: overtime advance (inside overtimeEarnings), other earnings advance (inside otherEarnings). */
  advanceOvertime?: number;
  advanceOtherEarnings?: number;
  /** Advances already paid, deducted from net pay (inside totalDeductions). */
  advanceRecovery?: number;
  ytdAdvanceRecovery?: number;
  ytdOtherDeductions?: number;
  ytdTotalDeductions?: number;
  ytdNetPay?: number;
  ytdEmployerPension?: number;
  ytdEmployerSocial?: number;
}

export interface EarningLine { label: string; amount: number; hours?: number; ytd?: number }
export interface DeductionLine { label: string; current: number; ytd?: number }

const has = (n: number | undefined) => (n ?? 0) > 0.004;

export function payslipEarningLines(countryCode: string, a: PayslipAmounts): EarningLine[] {
  const y = a.ytdEarnings;
  const keep = (l: EarningLine, i: number) => i === 0 || has(l.amount) || has(l.ytd);
  const advOt = a.advanceOvertime ?? 0;
  const advOther = a.advanceOtherEarnings ?? 0;
  const yAdvOt = y?.advanceOvertime ?? 0;
  const yAdvOther = y?.advanceOtherEarnings ?? 0;
  const minus = (v: number | undefined, d: number) => (v === undefined ? undefined : Math.round((v - d) * 100) / 100);
  const advanceLines: EarningLine[] = [
    { label: 'Overtime advance (paid during the period)', amount: advOt, ytd: y ? yAdvOt : undefined },
    { label: 'Earnings advance (paid during the period)', amount: advOther, ytd: y ? yAdvOther : undefined },
  ];
  if (countryCode === 'NG') {
    const p = splitNigeriaRegular(a.regularEarnings || 0);
    const py = y ? splitNigeriaRegular(y.regularEarnings) : undefined;
    return ([
      { label: 'Basic Salary', amount: p.basic, ytd: py?.basic },
      { label: 'Housing Allowance (50% of basic)', amount: p.housing, ytd: py?.housing },
      { label: 'Transport Allowance (30% of basic)', amount: p.transport, ytd: py?.transport },
      { label: 'Utility/Other Allowance (20% of basic)', amount: p.utility, ytd: py?.utility },
      { label: 'Leave Pay', amount: a.vacationPay ?? 0, ytd: y?.vacationPay },
      { label: 'Incentive', amount: a.commission ?? 0, ytd: y?.commission },
      { label: 'Overtime', amount: (a.overtimeEarnings || 0) - advOt, ytd: minus(y?.overtimeEarnings, yAdvOt) },
      { label: 'Bonus', amount: a.bonus ?? 0, ytd: y?.bonus },
      { label: 'Other Earnings', amount: (a.otherEarnings ?? 0) - advOther, ytd: minus(y?.otherEarnings, yAdvOther) },
      ...advanceLines,
    ] as EarningLine[]).filter(keep);
  }
  return ([
    { label: 'Regular Earnings', amount: a.regularEarnings || 0, hours: a.regularHours, ytd: y?.regularEarnings },
    { label: 'Overtime Earnings', amount: (a.overtimeEarnings || 0) - advOt, hours: a.overtimeHours, ytd: minus(y?.overtimeEarnings, yAdvOt) },
    { label: 'Vacation Pay', amount: a.vacationPay ?? 0, ytd: y?.vacationPay },
    { label: 'Bonus', amount: a.bonus ?? 0, ytd: y?.bonus },
    { label: 'Commission', amount: a.commission ?? 0, ytd: y?.commission },
    { label: 'Other Earnings', amount: (a.otherEarnings ?? 0) - advOther, ytd: minus(y?.otherEarnings, yAdvOther) },
    ...advanceLines,
  ] as EarningLine[]).filter(keep);
}

export function payslipDeductionLines(countryCode: string, a: PayslipAmounts): DeductionLine[] {
  if (countryCode === 'NG') {
    return [
      { label: 'Pension - Employee (8%)', current: a.cppContribution, ytd: a.ytdCpp },
      { label: 'National Housing Fund (2.5% of basic)', current: a.eiPremium, ytd: a.ytdEi },
      { label: 'PAYE Income Tax', current: a.federalTax, ytd: a.ytdFederalTax },
      { label: 'Other Deductions', current: a.otherDeductions ?? 0, ytd: a.ytdOtherDeductions },
      { label: 'Less: Advances Already Paid', current: a.advanceRecovery ?? 0, ytd: a.ytdAdvanceRecovery },
    ].filter((l) => l.label.startsWith('Pension') || l.label.startsWith('PAYE') || has(l.current) || has(l.ytd));
  }
  const labels = getPayrollPdfConfig(countryCode).payStub;
  return [
    { label: labels.pensionLabel, current: a.cppContribution, ytd: a.ytdCpp },
    { label: labels.socialInsuranceLabel, current: a.eiPremium, ytd: a.ytdEi },
    { label: labels.federalTaxLabel, current: a.federalTax, ytd: a.ytdFederalTax },
    ...(labels.provincialTaxLabel ? [{ label: labels.provincialTaxLabel, current: a.provincialTax, ytd: a.ytdProvincialTax }] : []),
    { label: 'Other Deductions', current: a.otherDeductions ?? 0, ytd: a.ytdOtherDeductions },
    { label: 'Less: Advances Already Paid', current: a.advanceRecovery ?? 0, ytd: a.ytdAdvanceRecovery },
  ].filter((l) => has(l.current) || has(l.ytd));
}

/** Employer-paid contributions, shown for information (not deducted). */
export function payslipEmployerLines(countryCode: string, a: PayslipAmounts): EarningLine[] {
  if (countryCode !== 'NG') return [];
  return [
    { label: 'Pension - Employer (10%)', amount: a.employerPension ?? 0, ytd: a.ytdEmployerPension },
    { label: 'NSITF (1% of gross)', amount: a.employerSocial ?? 0, ytd: a.ytdEmployerSocial },
  ].filter((l) => has(l.amount) || has(l.ytd));
}

/** YTD totals with sensible fallbacks to the stored stub totals. */
export function payslipYtdTotals(countryCode: string, a: PayslipAmounts) {
  const deductions = payslipDeductionLines(countryCode, a);
  const totalDeductions = a.ytdTotalDeductions ?? deductions.reduce((sum, l) => sum + (l.ytd ?? 0), 0);
  return {
    gross: a.ytdGross,
    totalDeductions,
    net: a.ytdNetPay ?? a.ytdGross - totalDeductions,
  };
}

/** Region label for the employee block ("Province", "State", …). */
export function payslipRegionLabel(countryCode: string): string {
  return getPayrollPdfConfig(countryCode).payStub.regionLabel || 'Region';
}

/** One flat row for Excel exports, with country-correct column names. */
export function payslipExcelRow(countryCode: string, a: PayslipAmounts): Record<string, number> {
  const row: Record<string, number> = {};
  for (const l of payslipEarningLines(countryCode, a)) row[l.label] = l.amount;
  row['Gross Pay'] = a.grossPay;
  for (const l of payslipDeductionLines(countryCode, a)) {
    row[l.label] = l.current;
  }
  row['Total Deductions'] = a.totalDeductions;
  row['Net Pay'] = a.netPay;
  for (const l of payslipEmployerLines(countryCode, a)) row[l.label] = l.amount;
  for (const l of payslipEarningLines(countryCode, a)) {
    if (l.ytd !== undefined) row[`YTD ${l.label}`] = l.ytd;
  }
  const totals = payslipYtdTotals(countryCode, a);
  row['YTD Gross'] = totals.gross;
  for (const l of payslipDeductionLines(countryCode, a)) {
    if (l.ytd !== undefined) row[`YTD ${l.label}`] = l.ytd;
  }
  row['YTD Total Deductions'] = totals.totalDeductions;
  row['YTD Net Pay'] = totals.net;
  return row;
}
