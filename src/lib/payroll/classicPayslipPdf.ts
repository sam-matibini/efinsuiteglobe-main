/**
 * Classic payslip layout (used for Nigeria).
 *
 *   ┌ logo  Company name                                   PAYSLIP ┐
 *   │       address                          For the month of …    │
 *   ├ Employee details (two columns)                               ┤
 *   ├ EARNINGS             Current        Year to date              ┤
 *   │ …                                                            │
 *   │ GROSS PAY                                                    │
 *   ├ DEDUCTIONS           Current        Year to date              ┤
 *   │ TOTAL DEDUCTIONS                                             │
 *   ├ NET PAY              Current        Year to date              ┤
 *   │ Amount in words                                              │
 *   ├ Employer contributions (not deducted)                        ┤
 *   └ footer: computer-generated, confidential, page               ┘
 *
 * Amounts in the tables are plain numbers; the currency is in the headers.
 */
import jsPDF from 'jspdf';
import autoTable, { type CellHookData } from 'jspdf-autotable';
import { parseLocalDate } from '@/lib/utils';
import { getPayrollLocalization } from '@/data/payrollLocalization';
import { getCountryLocalization } from '@/data/countryLocalizations';
import {
  payslipDeductionLines,
  payslipEarningLines,
  payslipEmployerLines,
  payslipRegionLabel,
  payslipYtdTotals,
  type PayslipAmounts,
} from './payslipLines';
import { nairaInWords } from './payslipYtd';

export interface ClassicPayslipInput extends PayslipAmounts {
  employeeName: string;
  employeeNumber: string;
  department?: string;
  province?: string;
  employeeAddressLines?: string[];
  payPeriodStart: string;
  payPeriodEnd: string;
  payDate: string;
  companyName?: string;
  companyAddressLines?: string[];
  logoDataUrl?: string | null;
  countryCode: string;
}

const NAVY: [number, number, number] = [16, 42, 84];
const INK: [number, number, number] = [31, 41, 55];
const MUTED: [number, number, number] = [107, 114, 128];
const RULE: [number, number, number] = [209, 213, 219];
const STRIPE: [number, number, number] = [248, 249, 251];
const TOTAL_FILL: [number, number, number] = [236, 240, 246];

type DocWithTable = jsPDF & { lastAutoTable: { finalY: number } };

const fmtDate = (iso: string) =>
  iso
    ? parseLocalDate(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
    : '';

/** "November 2026" when the period is one calendar month, else null. */
function monthLabel(start: string, end: string): string | null {
  if (!start || !end || start.slice(0, 7) !== end.slice(0, 7) || start.slice(8, 10) !== '01') return null;
  const last = new Date(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0).getDate();
  if (Number(end.slice(8, 10)) !== last) return null;
  return parseLocalDate(start).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

export function generateClassicPayslip(d: ClassicPayslipInput): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }) as DocWithTable;
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;
  const CW = W - M * 2;
  const loc = getPayrollLocalization(d.countryCode);
  const currency = loc.currencyCode;
  const num = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const f = (v: number | undefined) => (v === undefined ? '-' : num.format(Math.abs(v) < 0.005 ? 0 : v));

  // ── Header ────────────────────────────────────────────────────────────────
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, W, 3, 'F');

  let x = M;
  const top = 12;
  if (d.logoDataUrl) {
    try {
      const p = doc.getImageProperties(d.logoDataUrl);
      const h = 16;
      const w = Math.min(34, Math.max(12, (p.width / p.height) * h));
      doc.addImage(d.logoDataUrl, p.fileType || 'PNG', M, top - 2, w, h);
      x = M + w + 5;
    } catch {
      // unreadable logo: name only
    }
  }
  const nameWidth = W / 2 + 10 - x;
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  const nameLines = doc.splitTextToSize(d.companyName || 'Pay Statement', nameWidth) as string[];
  doc.text(nameLines, x, top + 3);
  let leftY = top + 3 + nameLines.length * 5.2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  for (const line of (d.companyAddressLines ?? []).filter(Boolean)) {
    doc.text(line, x, leftY);
    leftY += 3.9;
  }

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('PAYSLIP', W - M, top + 4, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  const month = monthLabel(d.payPeriodStart, d.payPeriodEnd);
  doc.text(month ? `For the month of ${month}` : `Pay period ${fmtDate(d.payPeriodStart)} - ${fmtDate(d.payPeriodEnd)}`, W - M, top + 10, { align: 'right' });
  doc.setTextColor(...MUTED);
  doc.setFontSize(8.5);
  doc.text(`Pay date: ${fmtDate(d.payDate)}`, W - M, top + 14.5, { align: 'right' });

  let y = Math.max(leftY, top + 18) + 3;
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(0.5);
  doc.line(M, y, W - M, y);
  y += 4;

  // ── Employee details ──────────────────────────────────────────────────────
  const region = payslipRegionLabel(d.countryCode);
  const details: [string, string, string, string][] = [
    ['Employee name', d.employeeName, 'Pay period', `${fmtDate(d.payPeriodStart)} - ${fmtDate(d.payPeriodEnd)}`],
    ['Employee no.', d.employeeNumber, 'Pay date', fmtDate(d.payDate)],
    ['Department', d.department || '-', region, d.province || '-'],
    ['Address', (d.employeeAddressLines ?? []).filter(Boolean).join(', ') || '-', 'Currency', `${currency} (${getCountryLocalization(d.countryCode).currencyName || currency})`],
  ];
  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    theme: 'grid',
    body: details,
    styles: { fontSize: 8.5, cellPadding: { top: 1.8, bottom: 1.8, left: 2.5, right: 2.5 }, textColor: INK, lineColor: RULE, lineWidth: 0.2, overflow: 'linebreak' },
    columnStyles: {
      0: { cellWidth: 28, fontStyle: 'bold', textColor: MUTED, fillColor: STRIPE },
      1: { cellWidth: CW / 2 - 28 },
      2: { cellWidth: 26, fontStyle: 'bold', textColor: MUTED, fillColor: STRIPE },
      3: { cellWidth: CW / 2 - 26 },
    },
  });
  y = doc.lastAutoTable.finalY + 6;

  // ── Money tables ──────────────────────────────────────────────────────────
  const moneyTable = (
    title: string,
    rows: Array<[string, number, number | undefined]>,
    totalLabel: string | null,
    totalCurrent: number,
    totalYtd: number | undefined,
    opts: { muted?: boolean } = {},
  ) => {
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, bottom: 22 },
      theme: 'grid',
      head: [[title, `Current (${currency})`, `Year to date (${currency})`]],
      body: rows.map(([label, cur, ytd]) => [label, f(cur), f(ytd)]),
      foot: totalLabel ? [[totalLabel, f(totalCurrent), f(totalYtd)]] : undefined,
      showFoot: 'lastPage',
      styles: {
        fontSize: opts.muted ? 8.3 : 8.8,
        cellPadding: { top: 1.9, bottom: 1.9, left: 2.5, right: 2.5 },
        textColor: opts.muted ? MUTED : INK,
        lineColor: RULE,
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: opts.muted ? [243, 244, 246] : NAVY,
        textColor: opts.muted ? INK : 255,
        fontStyle: 'bold',
        fontSize: 8.3,
      },
      footStyles: { fillColor: TOTAL_FILL, textColor: INK, fontStyle: 'bold', fontSize: 9 },
      alternateRowStyles: { fillColor: opts.muted ? 255 : STRIPE },
      columnStyles: {
        0: { cellWidth: CW - 84 },
        1: { cellWidth: 42, halign: 'right' },
        2: { cellWidth: 42, halign: 'right' },
      },
      didParseCell: (h: CellHookData) => {
        if ((h.section === 'head' || h.section === 'foot') && h.column.index > 0) h.cell.styles.halign = 'right';
      },
    });
    y = doc.lastAutoTable.finalY + 5;
  };

  const earnings = payslipEarningLines(d.countryCode, d);
  const deductions = payslipDeductionLines(d.countryCode, d);
  const employer = payslipEmployerLines(d.countryCode, d);
  const totals = payslipYtdTotals(d.countryCode, d);

  moneyTable('EARNINGS', earnings.map((l) => [l.label, l.amount, l.ytd]), 'GROSS PAY', d.grossPay, totals.gross);
  moneyTable('DEDUCTIONS', deductions.map((l) => [l.label, l.current, l.ytd]), 'TOTAL DEDUCTIONS', d.totalDeductions, totals.totalDeductions);

  // ── Net pay ───────────────────────────────────────────────────────────────
  if (y > H - 60) {
    doc.addPage();
    y = 16;
  }
  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    theme: 'plain',
    body: [['NET PAY', `${currency} ${f(d.netPay)}`, `${currency} ${f(totals.net)}`]],
    styles: { fillColor: NAVY, textColor: 255, fontStyle: 'bold', fontSize: 11, cellPadding: { top: 3.2, bottom: 3.2, left: 3, right: 2.5 } },
    columnStyles: {
      0: { cellWidth: CW - 84 },
      1: { cellWidth: 42, halign: 'right', fontSize: 12 },
      2: { cellWidth: 42, halign: 'right', fontSize: 9.5, textColor: [203, 213, 225] },
    },
  });
  y = doc.lastAutoTable.finalY + 1;
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTED);
  doc.text('Year to date', W - M - 2.5, y + 3, { align: 'right' });
  if (currency === 'NGN') {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    const words = doc.splitTextToSize(`Amount in words: ${nairaInWords(d.netPay)}`, CW - 30) as string[];
    doc.text(words, M, y + 3);
    y += 3 + words.length * 3.8;
    doc.setFont('helvetica', 'normal');
  } else {
    y += 4;
  }
  y += 5;

  // ── Employer contributions ────────────────────────────────────────────────
  if (employer.length) {
    moneyTable(
      'EMPLOYER CONTRIBUTIONS (not deducted from pay)',
      employer.map((l) => [l.label, l.amount, l.ytd]),
      null,
      0,
      undefined,
      { muted: true },
    );
  }

  // ── Notes ─────────────────────────────────────────────────────────────────
  if (d.countryCode === 'NG') {
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    const note = doc.splitTextToSize(
      'PAYE is computed under the Nigeria Tax Act 2025 after pension, NHF, life assurance and rent relief, using the 0%-25% annual bands; incentive, overtime, bonus and other ad hoc earnings are taxed at the marginal rate. Pension is 8% (employee) and 10% (employer) of basic + housing + transport (plus any earnings marked pensionable) under the Pension Reform Act 2014. Other deductions are taken from net pay after PAYE and pension.',
      CW,
    ) as string[];
    if (y + note.length * 3.4 > H - 22) {
      doc.addPage();
      y = 16;
    }
    doc.text(note, M, y);
  }

  // ── Footer on every page ──────────────────────────────────────────────────
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.3);
    doc.line(M, H - 17, W - M, H - 17);
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.setFont('helvetica', 'normal');
    doc.text('This is a computer-generated payslip and does not require a signature.', M, H - 12.5);
    doc.text('Private and confidential', W - M, H - 12.5, { align: 'right' });
    doc.setFontSize(7);
    doc.text(
      `Powered by eFinsuite Globe  |  info@efintax.biz  |  Generated ${new Date().toLocaleDateString('en-GB')}${pages > 1 ? `  |  Page ${i} of ${pages}` : ''}`,
      W / 2,
      H - 8,
      { align: 'center' },
    );
    doc.setFillColor(...NAVY);
    doc.rect(0, H - 3, W, 3, 'F');
  }
  return doc;
}
