/**
 * PDF (A4 landscape) and Excel output for Nigerian payroll reports.
 */
import jsPDF from 'jspdf';
import autoTable, { type CellHookData } from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { NgCell, NgColumn, NgReport } from './ngPayrollReports';

const NAVY: [number, number, number] = [16, 42, 84];
const INK: [number, number, number] = [31, 41, 55];
const MUTED: [number, number, number] = [107, 114, 128];
const RULE: [number, number, number] = [209, 213, 219];

const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** Plain-text cell for PDF and screen (naira symbol is avoided: Helvetica lacks it). */
export function formatNgCell(v: NgCell, col: NgColumn): string {
  if (v === null || v === undefined || v === '') return col.type && col.type !== 'text' ? '-' : '';
  if (typeof v === 'number') {
    if (col.type === 'money') return money.format(Math.abs(v) < 0.005 ? 0 : v);
    if (col.type === 'percent') return `${whole.format(v)}%`;
    return whole.format(v);
  }
  if (col.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const [y, m, d] = v.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  return v.replace(/₦/g, 'NGN ');
}

export interface NgReportOrg { name: string; tin?: string | null; address?: string | null; logoDataUrl?: string | null }

export function ngReportFileName(report: NgReport, ext: 'pdf' | 'xlsx'): string {
  const slug = (s: string) => s.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '');
  return `${slug(report.title)}-${slug(report.periodLabel)}.${ext}`;
}

export function buildNgReportPdf(report: NgReport, org: NgReportOrg): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' }) as jsPDF & { lastAutoTable: { finalY: number } };
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 12;
  const safe = (s: string) => s.replace(/₦/g, 'NGN ').replace(/[≥]/g, '>=').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[—–]/g, '-').replace(/×/g, 'x');

  doc.setFillColor(...NAVY);
  doc.rect(0, 0, W, 2.5, 'F');
  let x = M;
  if (org.logoDataUrl) {
    try {
      const p = doc.getImageProperties(org.logoDataUrl);
      const h = 12;
      const w = Math.min(30, (p.width / p.height) * h);
      doc.addImage(org.logoDataUrl, p.fileType || 'PNG', M, 7, w, h);
      x = M + w + 4;
    } catch {
      // no logo
    }
  }
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(safe(org.name), x, 11.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(safe([org.address, org.tin ? `TIN: ${org.tin}` : ''].filter(Boolean).join('   |   ')), x, 16);

  doc.setTextColor(...NAVY);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(safe(report.title.toUpperCase()), W - M, 11.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text(safe(`${report.periodLabel}   |   For: ${report.authority}`), W - M, 16.5, { align: 'right' });

  let y = 22;
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(0.4);
  doc.line(M, y, W - M, y);
  y += 4.5;
  doc.setFontSize(7.6);
  doc.setTextColor(...MUTED);
  const basis = doc.splitTextToSize(safe(`Legal basis: ${report.legalBasis}${report.dueNote ? `.   Due: ${report.dueNote}.` : ''}`), W - M * 2) as string[];
  doc.text(basis, M, y);
  y += basis.length * 3.3 + 2;

  if (report.warnings.length) {
    doc.setFillColor(254, 243, 199);
    const lines = report.warnings.flatMap((w) => doc.splitTextToSize(safe(`! ${w}`), W - M * 2 - 6) as string[]);
    doc.rect(M, y - 1, W - M * 2, lines.length * 3.6 + 3, 'F');
    doc.setTextColor(146, 64, 14);
    doc.text(lines, M + 3, y + 2.2);
    y += lines.length * 3.6 + 5;
  }

  for (const t of report.tables) {
    if (y > H - 30) {
      doc.addPage();
      y = 14;
    }
    if (t.title) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.2);
      doc.setTextColor(...INK);
      doc.text(safe(t.title), M, y);
      y += 2;
    }
    const wide = t.columns.length > 12;
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, bottom: 16 },
      theme: 'grid',
      head: [t.columns.map((c) => safe(c.label))],
      body: t.rows.map((r) => t.columns.map((c) => safe(formatNgCell(r[c.key] ?? null, c)))),
      foot: t.totals ? [t.columns.map((c) => safe(formatNgCell(t.totals?.[c.key] ?? null, { ...c, type: c.type ?? 'text' })))] : undefined,
      showFoot: 'lastPage',
      styles: { fontSize: wide ? 6.4 : 7.6, cellPadding: wide ? 1.1 : 1.5, textColor: INK, lineColor: RULE, lineWidth: 0.15, overflow: 'linebreak' },
      headStyles: { fillColor: NAVY, textColor: 255, fontStyle: 'bold', fontSize: wide ? 6.3 : 7.4 },
      footStyles: { fillColor: [236, 240, 246], textColor: INK, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 249, 251] },
      didParseCell: (h: CellHookData) => {
        const col = t.columns[h.column.index];
        if (col && col.type && col.type !== 'text' && col.type !== 'date') h.cell.styles.halign = 'right';
      },
    });
    y = doc.lastAutoTable.finalY + 6;
  }

  if (report.notes.length) {
    if (y > H - 30) {
      doc.addPage();
      y = 14;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text('Notes', M, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...MUTED);
    for (const note of report.notes) {
      const lines = doc.splitTextToSize(safe(`- ${note}`), W - M * 2) as string[];
      if (y + lines.length * 3.4 > H - 14) {
        doc.addPage();
        y = 14;
      }
      doc.text(lines, M, y);
      y += lines.length * 3.4 + 1;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text(safe(`${org.name}  |  ${report.title}  |  ${report.periodLabel}`), M, H - 7);
    doc.text(`Prepared ${new Date().toLocaleDateString('en-GB')} with eFinsuite Globe   |   Page ${i} of ${pages}`, W - M, H - 7, { align: 'right' });
  }
  return doc;
}

export function downloadNgReportPdf(report: NgReport, org: NgReportOrg) {
  buildNgReportPdf(report, org).save(ngReportFileName(report, 'pdf'));
}

export function buildNgReportWorkbook(report: NgReport, org: NgReportOrg): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const aoa: (string | number | Date | null)[][] = [
    [report.title],
    [org.name + (org.tin ? `  (TIN ${org.tin})` : '')],
    [report.periodLabel],
    [`For: ${report.authority}`],
    [`Legal basis: ${report.legalBasis}`],
    ...(report.dueNote ? [[`Due: ${report.dueNote}`]] : []),
    [],
  ];
  const formats: { r: number; c: number; z: string }[] = [];
  for (const t of report.tables) {
    if (t.title) aoa.push([t.title]);
    aoa.push(t.columns.map((c) => c.label));
    const push = (row: Record<string, NgCell>) => {
      const r = aoa.length;
      aoa.push(t.columns.map((c, ci) => {
        const v = row[c.key];
        if (typeof v === 'number') {
          if (c.type === 'money') formats.push({ r, c: ci, z: '#,##0.00;[Red]-#,##0.00' });
          if (c.type === 'percent') formats.push({ r, c: ci, z: '0.00"%"' });
          return v;
        }
        if (c.type === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) {
          formats.push({ r, c: ci, z: 'dd/mm/yyyy' });
          return new Date(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)));
        }
        return v ?? '';
      }));
    };
    t.rows.forEach(push);
    if (t.totals) push(t.totals);
    aoa.push([]);
  }
  if (report.warnings.length) {
    aoa.push(['Check before filing']);
    report.warnings.forEach((w) => aoa.push([w]));
    aoa.push([]);
  }
  if (report.notes.length) {
    aoa.push(['Notes']);
    report.notes.forEach((n) => aoa.push([n]));
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true });
  for (const f of formats) {
    const cell = ws[XLSX.utils.encode_cell({ r: f.r, c: f.c })];
    if (cell) cell.z = f.z;
  }
  const maxCols = Math.max(...report.tables.map((t) => t.columns.length), 1);
  ws['!cols'] = Array.from({ length: maxCols }, (_, i) => ({ wch: i === 0 ? 30 : i === 1 ? 26 : 16 }));
  XLSX.utils.book_append_sheet(wb, ws, report.title.replace(/[\\/?*[\]:]/g, '').slice(0, 31));
  return wb;
}

export function downloadNgReportWorkbook(report: NgReport, org: NgReportOrg) {
  XLSX.writeFile(buildNgReportWorkbook(report, org), ngReportFileName(report, 'xlsx'));
}
