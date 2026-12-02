/**
 * Pay run register (the "Export Excel" on a pay run), shared by the Pay Runs
 * list and the pay run dialog.
 *
 * Nigeria: a payroll register in Nigerian terms (no CPP, EI, federal or
 * provincial tax, and no hours for salaried staff):
 *   earnings     Basic, Housing, Transport, Utility/Other (from the stored
 *                structure), Leave Pay, Overtime, Incentive, Bonus, Other
 *   deductions   Pension – Employee 8% (PRA 2014), NHF 2.5% (NHF Act),
 *                PAYE (Nigeria Tax Act 2025), other deductions, advances
 *   employer     Pension – Employer 10%, NSITF 1% (Employees' Compensation
 *                Act 2010)
 * with a title block, ₦ number format, totals and a statutory remittance
 * sheet (who each amount is paid to and when).
 *
 * Other countries keep the existing layout.
 */
import * as XLSX from 'xlsx';
import { stubRegularParts, type NgReportStub } from '@/lib/payroll/ngPayrollReports';

export interface RegisterStub {
  employee?: { first_name?: string | null; last_name?: string | null; employee_number?: string | null; department?: string | null; province?: string | null } | null;
  regular_hours?: number | null;
  regular_earnings?: number | null;
  overtime_hours?: number | null;
  overtime_earnings?: number | null;
  vacation_pay?: number | null;
  bonus?: number | null;
  commission?: number | null;
  other_earnings?: number | null;
  gross_pay?: number | null;
  cpp_contribution?: number | null;
  ei_premium?: number | null;
  federal_tax?: number | null;
  provincial_tax?: number | null;
  other_deductions?: number | null;
  advance_recovery?: number | null;
  total_deductions?: number | null;
  net_pay?: number | null;
  cpp_employer?: number | null;
  ei_employer?: number | null;
  earnings_breakdown?: unknown;
}

export interface RegisterRun {
  pay_period_start: string;
  pay_period_end: string;
  pay_date?: string | null;
  total_gross?: number | null;
  total_deductions?: number | null;
  total_net?: number | null;
}

const n = (v: unknown) => Number(v) || 0;
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const name = (s: RegisterStub) => (s.employee ? `${s.employee.first_name ?? ''} ${s.employee.last_name ?? ''}`.trim() : 'Unknown');

/** "November 2026", or "01 Nov 2026 – 15 Nov 2026" for part-month periods. */
export function ngPeriodLabel(start: string, end: string): string {
  const d = (s: string) => new Date(`${s}T00:00:00`);
  const a = d(start);
  const b = d(end);
  const lastDay = new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate();
  if (a.getDate() === 1 && b.getDate() === lastDay && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) {
    return a.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }
  const f = (x: Date) => x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  return `${f(a)} – ${f(b)}`;
}

export const NG_REGISTER_COLUMNS = [
  'S/N', 'Staff ID', 'Employee Name', 'Department',
  'Basic Salary', 'Housing Allowance', 'Transport Allowance', 'Utility/Other Allowance',
  'Leave Pay', 'Overtime', 'Incentive', 'Bonus', 'Other Earnings', 'Gross Pay',
  'Pension – Employee (8%)', 'NHF (2.5% of basic)', 'PAYE', 'Other Deductions', 'Advances Recovered',
  'Total Deductions', 'Net Pay',
  'Pension – Employer (10%)', 'NSITF (1%)', 'Total Employer Cost',
] as const;
const NG_MONEY_FROM = 4; // first amount column

/** One Nigerian register row as numbers, in NG_REGISTER_COLUMNS order (from Basic Salary on). */
export function ngRegisterAmounts(s: RegisterStub): number[] {
  const parts = stubRegularParts(s as unknown as NgReportStub);
  const pensionEE = n(s.cpp_contribution);
  const nhf = n(s.ei_premium);
  const paye = n(s.federal_tax) + n(s.provincial_tax);
  const advances = n(s.advance_recovery);
  const totalDed = n(s.total_deductions);
  // Other deductions: whatever is deducted beyond pension, NHF, PAYE and advances.
  const otherDed = r2(Math.max(0, totalDed - pensionEE - nhf - paye - advances));
  const pensionER = n(s.cpp_employer);
  const nsitf = n(s.ei_employer);
  return [
    parts.basic, parts.housing, parts.transport, parts.utility,
    n(s.vacation_pay), n(s.overtime_earnings), n(s.commission), n(s.bonus), n(s.other_earnings), n(s.gross_pay),
    pensionEE, nhf, paye, otherDed, advances,
    totalDed, n(s.net_pay),
    pensionER, nsitf, r2(pensionER + nsitf),
  ].map(r2);
}

function money(ws: XLSX.WorkSheet, fromRow: number, toRow: number, fromCol: number, toCol: number) {
  for (let r = fromRow; r <= toRow; r++) {
    for (let c = fromCol; c <= toCol; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = '#,##0.00';
    }
  }
}

function nigeriaWorkbook(stubs: RegisterStub[], run: RegisterRun, companyName: string): XLSX.WorkBook {
  const period = ngPeriodLabel(run.pay_period_start, run.pay_period_end);
  const sorted = [...stubs].sort((a, b) => (a.employee?.employee_number ?? '').localeCompare(b.employee?.employee_number ?? '', undefined, { numeric: true }));
  const body = sorted.map((s, i) => [i + 1, s.employee?.employee_number ?? '', name(s), s.employee?.department ?? '', ...ngRegisterAmounts(s)]);
  const totals = NG_REGISTER_COLUMNS.slice(NG_MONEY_FROM).map((_, k) => r2(body.reduce((t, row) => t + (row[NG_MONEY_FROM + k] as number), 0)));
  const title: (string | number)[][] = [
    [companyName || 'Company'],
    [`Payroll Register – ${period}`],
    [`Pay date: ${run.pay_date ? new Date(`${run.pay_date}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}   ·   Currency: Nigerian Naira (₦)   ·   Employees: ${stubs.length}`],
    [],
  ];
  const aoa = [...title, [...NG_REGISTER_COLUMNS], ...body, ['', '', 'TOTAL', '', ...totals]];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const headerRow = title.length;
  money(ws, headerRow + 1, headerRow + 1 + body.length, NG_MONEY_FROM, NG_REGISTER_COLUMNS.length - 1);
  ws['!cols'] = NG_REGISTER_COLUMNS.map((h, i) => ({ wch: i === 0 ? 5 : i === 2 ? 28 : Math.max(12, h.length + 2) }));
  ws['!merges'] = [0, 1, 2].map((r) => ({ s: { r, c: 0 }, e: { r, c: 8 } }));

  // Statutory remittances for the period.
  const col = (label: (typeof NG_REGISTER_COLUMNS)[number]) => totals[NG_REGISTER_COLUMNS.indexOf(label) - NG_MONEY_FROM];
  const pensionTotal = r2(col('Pension – Employee (8%)') + col('Pension – Employer (10%)'));
  const remit: (string | number)[][] = [
    [companyName || 'Company'],
    [`Statutory Remittances – ${period}`],
    [],
    ['Item', 'Amount (₦)', 'Paid to', 'Due', 'Law'],
    ['PAYE (employees’ income tax)', col('PAYE'), 'State Internal Revenue Service of each employee’s state of residence', '10th of the following month', 'Nigeria Tax Act 2025; Nigeria Tax Administration Act 2025'],
    ['Pension – employee (8%)', col('Pension – Employee (8%)'), 'Each employee’s Pension Fund Administrator (via PFC)', 'Within 7 working days of paying salaries', 'Pension Reform Act 2014, s.11'],
    ['Pension – employer (10%)', col('Pension – Employer (10%)'), 'Each employee’s Pension Fund Administrator (via PFC)', 'Within 7 working days of paying salaries', 'Pension Reform Act 2014, s.4'],
    ['Pension – total', pensionTotal, '', '', ''],
    ['National Housing Fund (2.5%)', col('NHF (2.5% of basic)'), 'Federal Mortgage Bank of Nigeria', 'Within 1 month of deduction', 'National Housing Fund Act'],
    ['NSITF (1% of payroll)', col('NSITF (1%)'), 'Nigeria Social Insurance Trust Fund', 'Monthly', 'Employees’ Compensation Act 2010, s.33'],
    [],
    ['Gross pay', col('Gross Pay')],
    ['Total deductions', col('Total Deductions')],
    ['Net pay (to employees’ banks)', col('Net Pay')],
    ['Total employer cost (gross + employer pension + NSITF)', r2(col('Gross Pay') + col('Total Employer Cost'))],
  ];
  const wsR = XLSX.utils.aoa_to_sheet(remit);
  money(wsR, 4, remit.length, 1, 1);
  wsR['!cols'] = [{ wch: 48 }, { wch: 16 }, { wch: 58 }, { wch: 36 }, { wch: 58 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Payroll Register');
  XLSX.utils.book_append_sheet(wb, wsR, 'Statutory Remittances');
  return wb;
}

function genericWorkbook(stubs: RegisterStub[], run: RegisterRun): XLSX.WorkBook {
  const sum = (k: keyof RegisterStub) => stubs.reduce((s, p) => s + n(p[k]), 0);
  const data: Record<string, string | number>[] = stubs.map((stub) => ({
    'Employee Name': name(stub),
    'Employee #': stub.employee?.employee_number || '',
    'Department': stub.employee?.department || '',
    'Regular Hours': n(stub.regular_hours),
    'Regular Earnings': n(stub.regular_earnings),
    'Overtime Hours': n(stub.overtime_hours),
    'Overtime Earnings': n(stub.overtime_earnings),
    'Vacation Pay': n(stub.vacation_pay),
    'Gross Pay': n(stub.gross_pay),
    'CPP': n(stub.cpp_contribution),
    'EI': n(stub.ei_premium),
    'Federal Tax': n(stub.federal_tax),
    'Provincial Tax': n(stub.provincial_tax),
    'Total Deductions': n(stub.total_deductions),
    'Net Pay': n(stub.net_pay),
  }));
  data.push({
    'Employee Name': 'TOTALS', 'Employee #': '', 'Department': '',
    'Regular Hours': sum('regular_hours'), 'Regular Earnings': sum('regular_earnings'),
    'Overtime Hours': sum('overtime_hours'), 'Overtime Earnings': sum('overtime_earnings'),
    'Vacation Pay': sum('vacation_pay'), 'Gross Pay': n(run.total_gross),
    'CPP': sum('cpp_contribution'), 'EI': sum('ei_premium'), 'Federal Tax': sum('federal_tax'), 'Provincial Tax': sum('provincial_tax'),
    'Total Deductions': n(run.total_deductions), 'Net Pay': n(run.total_net),
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), 'Pay Run');
  return wb;
}

export function buildPayRunRegister(countryCode: string, stubs: RegisterStub[], run: RegisterRun, companyName = '') {
  if (countryCode === 'NG') {
    const period = ngPeriodLabel(run.pay_period_start, run.pay_period_end).replace(/[^\w]+/g, '_').replace(/_+$/, '');
    return { workbook: nigeriaWorkbook(stubs, run, companyName), filename: `Payroll_Register_${period}.xlsx` };
  }
  return { workbook: genericWorkbook(stubs, run), filename: `PayRun_${run.pay_period_start}_to_${run.pay_period_end}.xlsx` };
}

// ── PDF payroll summary (Nigeria) ───────────────────────────────────────────

/**
 * Landscape payroll summary for a Nigerian pay run: one row per employee with
 * gross, pension, NHF, PAYE, other deductions and net pay, then the statutory
 * remittances. Amounts in "NGN 1,234.00" (the PDF fonts have no ₦ glyph).
 */
export async function buildNigeriaPayrollSummaryPdf(stubs: RegisterStub[], run: RegisterRun, companyName = '') {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const fmt = (v: number) => v.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const period = ngPeriodLabel(run.pay_period_start, run.pay_period_end);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  doc.text(companyName || 'Company', 14, 15);
  doc.setFontSize(12);
  doc.text(`Payroll Summary – ${period}`, 14, 22);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  const payDate = run.pay_date ? new Date(`${run.pay_date}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  doc.text(`Pay date: ${payDate}   ·   Currency: NGN (Nigerian Naira)   ·   Employees: ${stubs.length}`, 14, 28);

  const idx = (label: (typeof NG_REGISTER_COLUMNS)[number]) => NG_REGISTER_COLUMNS.indexOf(label) - NG_MONEY_FROM;
  const pick = ['Gross Pay', 'Pension – Employee (8%)', 'NHF (2.5% of basic)', 'PAYE', 'Other Deductions', 'Advances Recovered', 'Total Deductions', 'Net Pay', 'Pension – Employer (10%)', 'NSITF (1%)'] as const;
  const sorted = [...stubs].sort((a, b) => (a.employee?.employee_number ?? '').localeCompare(b.employee?.employee_number ?? '', undefined, { numeric: true }));
  const rows = sorted.map((s, i) => {
    const a = ngRegisterAmounts(s);
    return [String(i + 1), s.employee?.employee_number ?? '', name(s), ...pick.map((p) => a[idx(p)])];
  });
  const totals = pick.map((_, k) => r2(rows.reduce((t, r) => t + (r[3 + k] as number), 0)));
  autoTable(doc, {
    startY: 33,
    head: [['S/N', 'Staff ID', 'Employee', 'Gross Pay', 'Pension 8%', 'NHF', 'PAYE', 'Other Ded.', 'Advances', 'Total Ded.', 'Net Pay', 'Pension ER 10%', 'NSITF 1%']],
    body: rows.map((r) => r.map((c, i) => (i >= 3 ? fmt(c as number) : c))),
    foot: [['', '', 'TOTAL', ...totals.map(fmt)]],
    styles: { fontSize: 7.5, cellPadding: 1.4 },
    headStyles: { fillColor: [15, 40, 80], halign: 'center' },
    footStyles: { fillColor: [235, 238, 243], textColor: 20, fontStyle: 'bold' },
    columnStyles: Object.fromEntries(Array.from({ length: 10 }, (_, k) => [k + 3, { halign: 'right' as const }])),
    didParseCell: (d) => { if (d.section !== 'body' && d.column.index >= 3) d.cell.styles.halign = 'right'; },
    margin: { left: 14, right: 14 },
  });

  const t = (p: (typeof pick)[number]) => totals[pick.indexOf(p)];
  let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 8;
  if (y > doc.internal.pageSize.getHeight() - 50) { doc.addPage(); y = 20; }
  autoTable(doc, {
    startY: y,
    head: [['Statutory remittance', 'Amount (NGN)', 'Paid to', 'Due']],
    body: [
      ['PAYE', fmt(t('PAYE')), 'State IRS of each employee’s state of residence', '10th of the following month'],
      ['Pension (8% employee + 10% employer)', fmt(r2(t('Pension – Employee (8%)') + t('Pension – Employer (10%)'))), 'Employees’ Pension Fund Administrators', 'Within 7 working days of salary payment'],
      ['National Housing Fund', fmt(t('NHF (2.5% of basic)')), 'Federal Mortgage Bank of Nigeria', 'Within 1 month of deduction'],
      ['NSITF', fmt(t('NSITF (1%)')), 'Nigeria Social Insurance Trust Fund', 'Monthly'],
    ],
    styles: { fontSize: 8, cellPadding: 1.6 },
    headStyles: { fillColor: [15, 40, 80] },
    columnStyles: { 1: { halign: 'right' } },
    margin: { left: 14, right: W / 3 },
  });
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(7); doc.setTextColor(110);
    doc.text(`Powered by eFinsuite Globe  |  info@efintax.biz  |  Page ${p} of ${pages}`, W / 2, doc.internal.pageSize.getHeight() - 8, { align: 'center' });
  }
  const file = `Payroll_Summary_${period.replace(/[^\w]+/g, '_').replace(/_+$/, '')}.pdf`;
  return { doc, filename: file };
}
