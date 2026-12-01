/**
 * PDF and Excel output for customer statements.
 */
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import type { StatementLine, StatementResult } from "./customerStatement";
import {
  getStatementLabels,
  pdfSafe,
  statementFormatter,
  taxIdLabel,
  type StatementLabels,
  type StatementLanguage,
} from "./statementLocale";

export interface StatementParty {
  name: string;
  addressLines?: (string | null | undefined)[];
  email?: string | null;
  phone?: string | null;
  taxNumber?: string | null;
}

export interface StatementDocument {
  statement: StatementResult;
  organization: StatementParty & { logoDataUrl?: string | null; website?: string | null };
  customer: StatementParty;
  /** Organisation country: drives formats, tax label and default wording. */
  countryCode: string;
  language: StatementLanguage;
  /** Date printed as the statement date (normally today). */
  statementDate: string;
}

const lineTypeLabel = (l: StatementLine, t: StatementLabels) =>
  ({
    opening: t.balanceForward,
    invoice: t.invoice,
    payment: t.payment,
    online_payment: t.onlinePayment,
    credit_note: t.creditNote,
  })[l.kind];

const lineDetails = (l: StatementLine, t: StatementLabels) => {
  if (l.kind === "payment" || l.kind === "online_payment" || l.kind === "credit_note") {
    return l.description ? `${t.forInvoice} ${l.description}`.trim() : "";
  }
  return l.description;
};

export function statementFileName(doc: StatementDocument, ext: "pdf" | "xlsx"): string {
  const slug = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "customer";
  return `Statement-${slug(doc.customer.name)}-${doc.statement.currency}-${doc.statement.periodEnd}.${ext}`;
}

// ── Logo ────────────────────────────────────────────────────────────────────

/** Fetch a logo and convert it to a PNG data URL (any format the browser can draw). */
export async function loadLogoDataUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) return null;
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth || 400;
      canvas.height = img.naturalHeight || 200;
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

// ── PDF ─────────────────────────────────────────────────────────────────────

const BRAND: [number, number, number] = [30, 64, 175];
const MUTED: [number, number, number] = [107, 114, 128];
const DARK: [number, number, number] = [17, 24, 39];

export function buildStatementPdf(input: StatementDocument): jsPDF {
  const { statement: s, organization: org, customer, countryCode } = input;
  const t = getStatementLabels(input.language, countryCode);
  const f = statementFormatter(countryCode, s.currency, { forPdf: true });
  const P = (v: string | null | undefined) => pdfSafe(v ?? "");
  const taxLabel = taxIdLabel(countryCode, true);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = margin;

  // Header: logo + organisation on the left, title block on the right.
  let textX = margin;
  if (org.logoDataUrl) {
    try {
      const props = doc.getImageProperties(org.logoDataUrl);
      const h = 18;
      const w = Math.min(50, (props.width / props.height) * h);
      doc.addImage(org.logoDataUrl, "PNG", margin, y, w, h);
      textX = margin + w + 4;
    } catch {
      // Unreadable logo — print without it.
    }
  }
  doc.setTextColor(...DARK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(P(org.name), textX, y + 4);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  const orgLines = [
    ...(org.addressLines ?? []).filter(Boolean).map((l) => P(l)),
    [org.phone, org.email].filter(Boolean).map(P).join("  |  "),
    org.taxNumber ? `${taxLabel}: ${P(org.taxNumber)}` : "",
  ].filter(Boolean);
  orgLines.forEach((l, i) => doc.text(l, textX, y + 9 + i * 3.8));

  doc.setTextColor(...BRAND);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(P(t.title).toUpperCase(), pageW - margin, y + 5, { align: "right" });
  doc.setFontSize(8.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...MUTED);
  const rightLines = [
    `${t.statementDate}: ${f.date(input.statementDate)}`,
    s.type === "activity"
      ? `${t.period}: ${f.date(s.periodStart)} ${t.to} ${f.date(s.periodEnd)}`
      : `${t.asAt}: ${f.date(s.periodEnd)}`,
    `${t.currency}: ${s.currency}`,
  ];
  rightLines.forEach((l, i) => doc.text(P(l), pageW - margin, y + 11 + i * 3.8, { align: "right" }));

  y += Math.max(26, 11 + orgLines.length * 3.8 + 2);
  doc.setDrawColor(229, 231, 235);
  doc.line(margin, y, pageW - margin, y);
  y += 6;

  // Customer block (left) and amount-due box (right).
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(P(t.billTo).toUpperCase(), margin, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...DARK);
  doc.text(P(customer.name), margin, y + 5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  const custLines = [
    ...(customer.addressLines ?? []).filter(Boolean).map((l) => P(l)),
    [customer.email, customer.phone].filter(Boolean).map(P).join("  |  "),
    customer.taxNumber ? `${taxLabel}: ${P(customer.taxNumber)}` : "",
  ].filter(Boolean);
  custLines.forEach((l, i) => doc.text(l, margin, y + 9.5 + i * 3.8));

  const boxW = 66;
  const boxX = pageW - margin - boxW;
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(191, 219, 254);
  doc.roundedRect(boxX, y - 3, boxW, 24, 2, 2, "FD");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  doc.text(P(t.amountDue).toUpperCase(), boxX + 4, y + 2);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(...BRAND);
  doc.text(f.money(s.closingBalance), boxX + boxW - 4, y + 10, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(s.overdue > 0 ? 185 : MUTED[0], s.overdue > 0 ? 28 : MUTED[1], s.overdue > 0 ? 28 : MUTED[2]);
  doc.text(`${P(t.overdue)}: ${f.money(s.overdue)}`, boxX + boxW - 4, y + 17, { align: "right" });

  y += Math.max(26, 10 + custLines.length * 3.8 + 4);

  // Account summary (balance-forward only).
  if (s.type === "activity") {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: "plain",
      styles: { fontSize: 8.5, cellPadding: 1.6, textColor: DARK },
      head: [[P(t.openingBalance), P(t.invoicesIssued), P(t.paymentsReceived), P(t.creditsIssued), P(t.closingBalance)]],
      body: [[
        f.number(s.openingBalance),
        f.number(s.totalInvoiced),
        f.number(-s.totalPaid),
        f.number(-s.totalCredited),
        f.number(s.closingBalance),
      ]],
      headStyles: { textColor: MUTED, fontStyle: "normal", fontSize: 7.5, halign: "right" },
      bodyStyles: { halign: "right", fontStyle: "bold" },
      tableLineColor: [229, 231, 235],
      tableLineWidth: 0.2,
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  }

  // Main table.
  const money = (n: number) => (n ? f.number(n) : "");
  if (s.type === "activity") {
    const body = s.lines.map((l) =>
      l.kind === "opening"
        ? [f.date(l.date), { content: P(t.balanceForward), colSpan: 6 }, f.number(l.balance)]
        : [
      f.date(l.date),
      P(lineTypeLabel(l, t)),
      P(l.reference),
      P(lineDetails(l, t)),
      l.dueDate ? f.date(l.dueDate) : "",
      money(l.debit),
      money(l.credit),
      f.number(l.balance),
        ],
    );
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 18 },
      head: [[t.date, t.type, t.reference, t.details, t.dueDate, t.charges, t.credits, t.balance].map(P)],
      body: s.lines.length > 1 ? body : [...body, [{ content: P(t.noActivity), colSpan: 8, styles: { halign: "center", textColor: MUTED } }]],
      styles: { fontSize: 8, cellPadding: 1.8, textColor: DARK, overflow: "linebreak" },
      headStyles: { fillColor: BRAND, textColor: 255, fontSize: 7.8 },
      alternateRowStyles: { fillColor: [249, 250, 251] },
      columnStyles: {
        0: { cellWidth: 20 },
        1: { cellWidth: 24 },
        2: { cellWidth: 24 },
        4: { cellWidth: 20 },
        5: { halign: "right", cellWidth: 22 },
        6: { halign: "right", cellWidth: 22 },
        7: { halign: "right", cellWidth: 24, fontStyle: "bold" },
      },
      didParseCell: (d) => {
        if (d.section === "head" && d.column.index >= 5) d.cell.styles.halign = "right";
        if (d.section === "body" && d.row.index === 0) d.cell.styles.fontStyle = "bold";
      },
    });
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 18 },
      head: [[t.invoiceNo, t.invoiceDate, t.dueDate, t.amount, t.paid, t.outstanding, t.daysOverdue].map(P)],
      body: s.openItems.length
        ? s.openItems.map((o) => [
            P(o.invoiceNumber),
            f.date(o.invoiceDate),
            f.date(o.dueDate),
            f.number(o.total),
            f.number(o.paid),
            f.number(o.outstanding),
            o.daysOverdue ? String(o.daysOverdue) : "-",
          ])
        : [[{ content: P(t.noActivity), colSpan: 7, styles: { halign: "center", textColor: MUTED } }]],
      foot: [["", "", "", "", P(t.total), f.number(s.openItems.reduce((a, o) => a + o.outstanding, 0)), ""]],
      styles: { fontSize: 8, cellPadding: 1.8, textColor: DARK },
      headStyles: { fillColor: BRAND, textColor: 255, fontSize: 7.8 },
      footStyles: { fillColor: [243, 244, 246], textColor: DARK, fontStyle: "bold", halign: "right" },
      alternateRowStyles: { fillColor: [249, 250, 251] },
      columnStyles: { 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right", fontStyle: "bold" }, 6: { halign: "right" } },
      didParseCell: (d) => {
        if (d.section === "head" && d.column.index >= 3) d.cell.styles.halign = "right";
      },
    });
  }
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  // Aging summary.
  const agingHead = [t.current, t.d1_30, t.d31_60, t.d61_90, t.d90_plus];
  const agingBody = [s.aging.current, s.aging.d1_30, s.aging.d31_60, s.aging.d61_90, s.aging.d90_plus];
  if (Math.abs(s.aging.unapplied) >= 0.005) {
    agingHead.push(t.unapplied);
    agingBody.push(s.aging.unapplied);
  }
  agingHead.push(t.amountDue);
  agingBody.push(s.aging.total);
  if (y > doc.internal.pageSize.getHeight() - 45) {
    doc.addPage();
    y = margin;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...DARK);
  doc.text(P(t.aging), margin, y);
  autoTable(doc, {
    startY: y + 2,
    margin: { left: margin, right: margin, bottom: 18 },
    theme: "grid",
    head: [agingHead.map(P)],
    body: [agingBody.map((n) => f.number(n))],
    styles: { fontSize: 8, halign: "right", cellPadding: 1.8, textColor: DARK, lineColor: [229, 231, 235] },
    headStyles: { fillColor: [243, 244, 246], textColor: MUTED, fontStyle: "normal", fontSize: 7.5, halign: "right" },
    didParseCell: (d) => {
      if (d.column.index === agingHead.length - 1) d.cell.styles.fontStyle = "bold";
      if (d.section === "body" && d.column.index >= 1 && d.column.index <= 4 && agingBody[d.column.index] > 0.004) {
        d.cell.styles.textColor = [185, 28, 28];
      }
    },
  });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...MUTED);
  for (const line of [t.footer, t.remittance]) {
    const wrapped = doc.splitTextToSize(P(line), pageW - margin * 2) as string[];
    doc.text(wrapped, margin, y);
    y += wrapped.length * 3.6 + 1;
  }

  // Page footer on every page.
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const h = doc.internal.pageSize.getHeight();
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(`${P(org.name)} - ${P(t.title)} - ${P(customer.name)}`, margin, h - 8);
    doc.text(`${P(t.page)} ${i} ${P(t.of)} ${pages}`, pageW - margin, h - 8, { align: "right" });
  }
  return doc;
}

export function downloadStatementPdf(input: StatementDocument) {
  buildStatementPdf(input).save(statementFileName(input, "pdf"));
}

// ── Excel ───────────────────────────────────────────────────────────────────

// SheetJS reads Date objects in local time, so build them at local midnight;
// a UTC date would land on the previous day for users west of Greenwich.
const toExcelDate = (iso: string) =>
  iso ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) : "";

export function buildStatementWorkbook(input: StatementDocument): XLSX.WorkBook {
  const { statement: s, organization: org, customer, countryCode } = input;
  const t = getStatementLabels(input.language, countryCode);
  const taxLabel = taxIdLabel(countryCode);
  const numFmt = "#,##0.00;[Red]-#,##0.00";
  const wb = XLSX.utils.book_new();

  const header: (string | number | Date)[][] = [
    [t.title],
    [org.name],
    ...(org.taxNumber ? [[`${taxLabel}: ${org.taxNumber}`]] : []),
    [],
    [t.billTo, customer.name],
    ...(customer.taxNumber ? [[taxLabel, customer.taxNumber]] : []),
    [t.statementDate, toExcelDate(input.statementDate)],
    s.type === "activity"
      ? [t.period, toExcelDate(s.periodStart), t.to, toExcelDate(s.periodEnd)]
      : [t.asAt, toExcelDate(s.periodEnd)],
    [t.currency, s.currency],
    [],
  ];

  let rows: (string | number | Date)[][];
  let moneyCols: number[];
  if (s.type === "activity") {
    const summary: (string | number | Date)[][] = [
      [t.accountSummary],
      [t.openingBalance, s.openingBalance],
      [t.invoicesIssued, s.totalInvoiced],
      [t.paymentsReceived, -s.totalPaid],
      [t.creditsIssued, -s.totalCredited],
      [t.closingBalance, s.closingBalance],
      [t.overdue, s.overdue],
      [],
    ];
    const tableHead = [t.date, t.type, t.reference, t.details, t.dueDate, t.charges, t.credits, t.balance];
    const tableRows = s.lines.map((l) => [
      toExcelDate(l.date),
      lineTypeLabel(l, t),
      l.reference,
      lineDetails(l, t),
      l.dueDate ? toExcelDate(l.dueDate) : "",
      l.debit || "",
      l.credit || "",
      l.balance,
    ]);
    rows = [...header, ...summary, tableHead, ...tableRows];
    moneyCols = [5, 6, 7];
  } else {
    const tableHead = [t.invoiceNo, t.invoiceDate, t.dueDate, t.amount, t.paid, t.outstanding, t.daysOverdue];
    const tableRows = s.openItems.map((o) => [
      o.invoiceNumber,
      toExcelDate(o.invoiceDate),
      toExcelDate(o.dueDate),
      o.total,
      o.paid,
      o.outstanding,
      o.daysOverdue,
    ]);
    rows = [...header, tableHead, ...tableRows, ["", "", "", "", t.total, s.openItems.reduce((a, o) => a + o.outstanding, 0)]];
    moneyCols = [3, 4, 5];
  }

  const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true });
  const range = XLSX.utils.decode_range(ws["!ref"] || "A1");
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cell) continue;
      if (cell.t === "d") cell.z = "yyyy-mm-dd";
      else if (cell.t === "n" && (moneyCols.includes(c) || c === 1)) cell.z = numFmt;
    }
  }
  ws["!cols"] = [{ wch: 22 }, { wch: 18 }, { wch: 16 }, { wch: 26 }, { wch: 14 }, { wch: 15 }, { wch: 15 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws, s.type === "activity" ? "Statement" : "Open items");

  const agingRows: (string | number)[][] = [
    [t.aging, s.currency],
    [t.current, s.aging.current],
    [t.d1_30, s.aging.d1_30],
    [t.d31_60, s.aging.d31_60],
    [t.d61_90, s.aging.d61_90],
    [t.d90_plus, s.aging.d90_plus],
    [t.unapplied, s.aging.unapplied],
    [t.amountDue, s.aging.total],
  ];
  const wsAging = XLSX.utils.aoa_to_sheet(agingRows);
  for (let r = 1; r < agingRows.length; r++) {
    const cell = wsAging[XLSX.utils.encode_cell({ r, c: 1 })];
    if (cell) cell.z = numFmt;
  }
  wsAging["!cols"] = [{ wch: 26 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsAging, "Aging");
  return wb;
}

export function downloadStatementWorkbook(input: StatementDocument) {
  XLSX.writeFile(buildStatementWorkbook(input), statementFileName(input, "xlsx"));
}

export function statementWorkbookBase64(input: StatementDocument): string {
  return XLSX.write(buildStatementWorkbook(input), { type: "base64", bookType: "xlsx" });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
