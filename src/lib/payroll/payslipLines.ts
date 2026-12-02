/**
 * Payslip lines with country-correct labels, shared by the on-screen pay
 * stubs and their Excel exports (the PDF generator draws the same lines).
 *
 * Nigeria: regular pay is shown as basic / housing / transport / utility,
 * incentive / overtime / bonus are separate earnings, and deductions are
 * Pension (8%), NHF and PAYE — never CPP, EI or federal tax.
 */
import { getPayrollPdfConfig } from '@/lib/payroll/slipFieldMapping';
import { splitByStructure, STANDARD_NG_STRUCTURE, structureLineLabel } from '@/lib/payroll/payStructure';

/** Regular pay split stored on the stub (pay_stubs.earnings_breakdown). */
export interface PayslipStructureLine { key: string; label: string; pctOfBasic?: number; amount: number }
export interface PayslipAdHocEarning { label: string; amount: number; pensionable?: boolean }
export interface PayslipDeductionDetail { type?: string; label: string; amount: number; recurring?: boolean }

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
    /** Structure lines YTD by key (basic, housing, …). */
    structure?: Record<string, PayslipStructureLine>;
    /** Ad hoc earnings YTD by label. */
    adHoc?: Record<string, number>;
  };
  /** Nigeria: regular pay split over the employee's structure. Omitted → standard 100/50/30/20. */
  earningsBreakdown?: PayslipStructureLine[];
  /** Nigeria: one-off taxable earnings (inside otherEarnings). */
  adHocEarnings?: PayslipAdHocEarning[];
  /** Deductions taken from net pay (inside otherDeductions). */
  deductionDetails?: PayslipDeductionDetail[];
  /** YTD of deductionDetails by label. */
  ytdDeductionDetails?: Record<string, number>;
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
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** YTD structure lines when stubs predate the stored breakdown (standard 100/50/30/20). */
function structureYtdFallback(regularYtd: number): Record<string, PayslipStructureLine> {
  const out: Record<string, PayslipStructureLine> = {};
  for (const l of splitByStructure(regularYtd || 0, STANDARD_NG_STRUCTURE).lines) out[l.key] = l;
  return out;
}

/** Deductions itemised from deductionDetails, plus whatever else is in otherDeductions. */
function otherDeductionLines(a: PayslipAmounts): DeductionLine[] {
  const details = a.deductionDetails ?? [];
  const yd = a.ytdDeductionDetails;
  const byLabel = new Map<string, number>();
  for (const d of details) byLabel.set(d.label, r2((byLabel.get(d.label) ?? 0) + d.amount));
  const lines: DeductionLine[] = [...byLabel.entries()].map(([label, current]) => ({ label, current, ytd: yd ? yd[label] ?? current : undefined }));
  if (yd) for (const [label, v] of Object.entries(yd)) if (!byLabel.has(label)) lines.push({ label, current: 0, ytd: v });
  const detailTotal = details.reduce((sum, d) => sum + d.amount, 0);
  const ydTotal = yd ? Object.values(yd).reduce((sum, v) => sum + v, 0) : 0;
  lines.push({
    label: 'Other Deductions',
    current: r2((a.otherDeductions ?? 0) - detailTotal),
    ytd: a.ytdOtherDeductions === undefined ? undefined : r2(a.ytdOtherDeductions - ydTotal),
  });
  return lines;
}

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
    const lines = a.earningsBreakdown?.length
      ? a.earningsBreakdown
      : splitByStructure(a.regularEarnings || 0, STANDARD_NG_STRUCTURE).lines;
    const ys = y ? (y.structure ?? structureYtdFallback(y.regularEarnings)) : undefined;
    const structureLines: EarningLine[] = lines.map((l) => ({
      label: structureLineLabel(l), amount: l.amount, ytd: ys ? ys[l.key]?.amount ?? 0 : undefined,
    }));
    // Lines earned earlier in the year under a structure line not on this slip.
    if (ys) {
      for (const [key, l] of Object.entries(ys)) {
        if (!lines.some((x) => x.key === key)) structureLines.push({ label: structureLineLabel(l), amount: 0, ytd: l.amount });
      }
    }
    const adHoc = a.adHocEarnings ?? [];
    const adHocTotal = adHoc.reduce((sum, e) => sum + e.amount, 0);
    const yAdHoc = y?.adHoc ?? {};
    const yAdHocTotal = Object.values(yAdHoc).reduce((sum, v) => sum + v, 0);
    const adHocLines: EarningLine[] = adHoc.map((e) => ({
      label: e.pensionable ? `${e.label} (pensionable)` : e.label, amount: e.amount, ytd: y ? yAdHoc[e.label] ?? e.amount : undefined,
    }));
    for (const [label, v] of Object.entries(yAdHoc)) {
      if (!adHoc.some((e) => e.label === label)) adHocLines.push({ label, amount: 0, ytd: v });
    }
    return ([
      ...structureLines,
      { label: 'Leave Pay', amount: a.vacationPay ?? 0, ytd: y?.vacationPay },
      { label: 'Incentive', amount: a.commission ?? 0, ytd: y?.commission },
      { label: 'Overtime', amount: (a.overtimeEarnings || 0) - advOt, ytd: minus(y?.overtimeEarnings, yAdvOt) },
      { label: 'Bonus', amount: a.bonus ?? 0, ytd: y?.bonus },
      ...adHocLines,
      { label: 'Other Earnings', amount: r2((a.otherEarnings ?? 0) - advOther - adHocTotal), ytd: minus(y?.otherEarnings, yAdvOther + yAdHocTotal) },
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
      ...otherDeductionLines(a),
      { label: 'Less: Advances Already Paid', current: a.advanceRecovery ?? 0, ytd: a.ytdAdvanceRecovery },
    ].filter((l) => l.label.startsWith('Pension') || l.label.startsWith('PAYE') || has(l.current) || has(l.ytd));
  }
  const labels = getPayrollPdfConfig(countryCode).payStub;
  return [
    { label: labels.pensionLabel, current: a.cppContribution, ytd: a.ytdCpp },
    { label: labels.socialInsuranceLabel, current: a.eiPremium, ytd: a.ytdEi },
    { label: labels.federalTaxLabel, current: a.federalTax, ytd: a.ytdFederalTax },
    ...(labels.provincialTaxLabel ? [{ label: labels.provincialTaxLabel, current: a.provincialTax, ytd: a.ytdProvincialTax }] : []),
    ...otherDeductionLines(a),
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

const asArray = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : [];

/** Payslip detail from a pay_stubs row (earnings_breakdown, ad_hoc_earnings, deduction_details). */
export function payslipDetailFromStub(stub: unknown): Pick<PayslipAmounts, 'earningsBreakdown' | 'adHocEarnings' | 'deductionDetails'> {
  const s = (stub && typeof stub === 'object' ? stub : {}) as Record<string, unknown>;
  const breakdown = asArray(s.earnings_breakdown).map((l) => ({
    key: String(l.key ?? ''), label: String(l.label ?? ''),
    pctOfBasic: l.pct_of_basic === undefined || l.pct_of_basic === null ? undefined : Number(l.pct_of_basic),
    amount: Number(l.amount) || 0,
  })).filter((l) => l.key && l.label);
  const adHoc = asArray(s.ad_hoc_earnings).map((e) => ({ label: String(e.label ?? 'Other Earning'), amount: Number(e.amount) || 0, pensionable: e.pensionable === true }));
  const deductions = asArray(s.deduction_details).map((d) => ({
    type: d.type ? String(d.type) : undefined, label: String(d.label ?? 'Other Deduction'), amount: Number(d.amount) || 0, recurring: d.recurring === true,
  }));
  return {
    earningsBreakdown: breakdown.length ? breakdown : undefined,
    adHocEarnings: adHoc.length ? adHoc : undefined,
    deductionDetails: deductions.length ? deductions : undefined,
  };
}
