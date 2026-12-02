import jsPDF from 'jspdf';
import { parseLocalDate } from '@/lib/utils';
import { getPayrollPdfConfig } from '@/lib/payroll/slipFieldMapping';
import { getPayrollLocalization } from '@/data/payrollLocalization';
import { buildPdfCurrencyFormatter } from '@/lib/payroll/pdfCurrency';
import { firstCountryCode } from '@/lib/payroll/countryCode';
import type { PayslipAmounts } from '@/lib/payroll/payslipLines';
import { generateClassicPayslip } from '@/lib/payroll/classicPayslipPdf';
import { getDocumentLogoUrl } from '@/lib/getDocumentLogo';
import type { Organization } from '@/hooks/useOrganization';


export interface PayStubData {
  // Employee Info
  employeeName: string;
  employeeNumber: string;
  department?: string;
  province: string;
  employeeAddress?: string;
  // Structured employee address (preferred; renders on multiple lines)
  employeeAddressLine1?: string;
  employeeAddressLine2?: string;
  employeeCity?: string;
  employeeProvince?: string;
  employeePostalCode?: string;
  employeeCountry?: string;

  // Pay Period Info
  payPeriodStart: string;
  payPeriodEnd: string;
  payDate: string;

  // Earnings
  regularHours: number;
  regularEarnings: number;
  overtimeHours: number;
  overtimeEarnings: number;
  vacationHours: number;
  vacationPay: number;
  sickHours: number;
  bonus: number;
  commission: number;
  otherEarnings: number;
  grossPay: number;

  // Deductions
  cppContribution: number;
  eiPremium: number;
  federalTax: number;
  provincialTax: number;
  otherDeductions: number;
  totalDeductions: number;

  // Net Pay
  netPay: number;

  // YTD
  ytdGross: number;
  ytdCpp: number;
  ytdEi: number;
  ytdFederalTax: number;
  ytdProvincialTax: number;

  // Employer contributions (not deducted from pay). Nigeria: pension 10% + NSITF 1%.
  employerPension?: number;
  employerSocial?: number;

  // Line-by-line YTD (see lib/payroll/payslipYtd). When omitted, earnings show no YTD.
  ytdEarnings?: PayslipAmounts['ytdEarnings'];
  ytdOtherDeductions?: number;
  ytdTotalDeductions?: number;
  ytdNetPay?: number;
  ytdEmployerPension?: number;
  ytdEmployerSocial?: number;

  // Advances paid during the period (see lib/payroll/payrollAdvances)
  advanceOvertime?: number;
  advanceOtherEarnings?: number;
  advanceRecovery?: number;
  ytdAdvanceRecovery?: number;

  // Pay structure detail (see lib/payroll/payStructure)
  earningsBreakdown?: PayslipAmounts['earningsBreakdown'];
  adHocEarnings?: PayslipAmounts['adHocEarnings'];
  deductionDetails?: PayslipAmounts['deductionDetails'];
  ytdDeductionDetails?: PayslipAmounts['ytdDeductionDetails'];

  // Company Info
  companyName?: string;
  companyAddressLine1?: string;
  companyAddressLine2?: string;
  companyCity?: string;
  companyProvince?: string;
  companyPostalCode?: string;
  companyCountry?: string;

  // Country / locale for labels + currency formatting (defaults to CA / CAD)
  countryCode?: string;

  // Optional preloaded org logo as data URL (PNG/JPEG). If omitted, no logo is drawn.
  logoDataUrl?: string | null;
  logoMimeType?: 'PNG' | 'JPEG';
}

/**
 * Preload an image URL as a base64 data URL suitable for jsPDF.addImage.
 * Returns null on any failure (missing url, CORS, network, etc.) so callers can degrade gracefully.
 */
export async function loadImageAsDataUrl(url?: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string) || null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

const buildFormatCurrency = (countryCode?: string) => buildPdfCurrencyFormatter(countryCode);


const formatDate = (dateStr: string): string => {
  return parseLocalDate(dateStr).toLocaleDateString('en-CA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

/** Build stacked address lines from either structured fields or a legacy comma-joined string. */
export function buildAddressLines(opts: {
  line1?: string;
  line2?: string;
  city?: string;
  province?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  fallback?: string;
}): string[] {
  const { line1, line2, city, province, region, postalCode, country, fallback } = opts;
  const administrativeRegion = region || province;
  const hasStructured = !!(line1 || line2 || city || administrativeRegion || postalCode || country);
  if (hasStructured) {
    const cityRegion = [city, administrativeRegion].filter(Boolean).join(', ');
    const cityLine = [cityRegion, postalCode].filter(Boolean).join(' ');
    return [line1, line2, cityLine, country].filter((v): v is string => !!v && v.trim().length > 0);
  }
  if (fallback && fallback.trim().length > 0) {
    // Split legacy single-line address on commas into stacked lines.
    return fallback.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

/** Resolve the slip's country from the data (stored as "NG" or "Nigeria" on most records). */
export function payStubCountry(data: PayStubData): string {
  return firstCountryCode([data.countryCode, data.companyCountry, data.employeeCountry], 'CA');
}

/**
 * Fill in the country and the organisation's payroll logo (Settings → document logos).
 * Use before generating a slip from any screen so every path brands it the same way.
 */
export async function withPayslipBranding(
  data: PayStubData,
  organization: Partial<Organization> | null | undefined,
): Promise<PayStubData> {
  const countryCode = firstCountryCode([data.countryCode, organization?.country, data.companyCountry, data.employeeCountry], 'CA');
  const logoDataUrl = data.logoDataUrl ?? (await loadImageAsDataUrl(getDocumentLogoUrl(organization as Organization, 'payroll')));
  return { ...data, countryCode, logoDataUrl };
}

export function generatePayStubPdf(data: PayStubData): jsPDF {
  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const leftMargin = 15;
  const rightMargin = pageWidth - 15;
  const rightCol = pageWidth / 2 + 10;
  let y = 20;

  const countryCode = payStubCountry(data);
  const isNg = countryCode === 'NG';
  if (isNg) {
    return generateClassicPayslip({
      ...data,
      countryCode,
      employeeAddressLines: buildAddressLines({
        line1: data.employeeAddressLine1,
        line2: data.employeeAddressLine2,
        city: data.employeeCity,
        region: data.employeeProvince,
        postalCode: data.employeePostalCode,
        country: data.employeeCountry,
        fallback: data.employeeAddress,
      }),
      companyAddressLines: buildAddressLines({
        line1: data.companyAddressLine1,
        line2: data.companyAddressLine2,
        city: data.companyCity,
        region: data.companyProvince,
        postalCode: data.companyPostalCode,
        country: data.companyCountry,
      }),
    });
  }
  const formatCurrency = buildFormatCurrency(countryCode);
  const labels = getPayrollPdfConfig(countryCode).payStub;


  // ==== Header: logo + company name (left) / employer mailing address (right) ====
  const headerTop = y;
  const halfGap = 6;
  const leftColMaxW = pageWidth / 2 - leftMargin - halfGap;
  const rightColMaxW = pageWidth / 2 - leftMargin - halfGap;

  // Left column: optional logo, then company name (wrapped)
  let headerLeftY = headerTop;
  let nameStartX = leftMargin;
  if (data.logoDataUrl) {
    try {
      // Keep the logo's proportions inside an 18 × 32 mm box.
      const props = doc.getImageProperties(data.logoDataUrl);
      const logoH = 14;
      const logoW = Math.min(32, Math.max(10, (props.width / props.height) * logoH));
      doc.addImage(data.logoDataUrl, props.fileType || data.logoMimeType || 'PNG', leftMargin, headerTop - 4, logoW, logoH);
      nameStartX = leftMargin + logoW + 3;
    } catch {
      // ignore bad image, continue with text only
    }
  }
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(0, 0, 0);
  const nameLines: string[] = doc.splitTextToSize(
    data.companyName || 'Pay Statement',
    Math.max(40, pageWidth / 2 - halfGap - nameStartX),
  );
  nameLines.forEach((line, i) => {
    doc.text(line, nameStartX, headerTop + i * 6);
  });
  headerLeftY = headerTop + Math.max(nameLines.length * 6, data.logoDataUrl ? 12 : 6);

  // Right column: employer mailing address only (no duplicate company name)
  const employerAddress = buildAddressLines({
    line1: data.companyAddressLine1,
    line2: data.companyAddressLine2,
    city: data.companyCity,
    region: data.companyProvince,
    postalCode: data.companyPostalCode,
    country: data.companyCountry,
  });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(80, 80, 80);
  let addrY = headerTop;
  employerAddress.forEach((line) => {
    const wrapped: string[] = doc.splitTextToSize(line, rightColMaxW);
    wrapped.forEach((w) => {
      doc.text(w, rightMargin, addrY, { align: 'right' });
      addrY += 4.5;
    });
  });
  doc.setTextColor(0, 0, 0);

  // Sub-title centered — placed safely below whichever column is taller
  y = Math.max(headerLeftY, addrY) + 6;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(labels.title, pageWidth / 2, y, { align: 'center' });

  // Divider
  y += 4;
  doc.setDrawColor(200, 200, 200);
  doc.line(leftMargin, y, pageWidth - leftMargin, y);

  // ==== Employee (left, stacked address) & Pay Period (right) ====
  y += 8;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text('EMPLOYEE', leftMargin, y);
  doc.text('PAY PERIOD', rightCol, y);

  const empAddress = buildAddressLines({
    line1: data.employeeAddressLine1,
    line2: data.employeeAddressLine2,
    city: data.employeeCity,
    region: data.employeeProvince,
    postalCode: data.employeePostalCode,
    country: data.employeeCountry,
    fallback: data.employeeAddress,
  });

  // Left column lines
  const leftLines: Array<{ text: string; bold?: boolean }> = [
    { text: data.employeeName, bold: true },
    ...empAddress.map((t) => ({ text: t })),
    { text: `Employee #: ${data.employeeNumber}` },
    { text: `${labels.regionLabel}: ${data.province}` },
  ];
  if (data.department) leftLines.push({ text: `Department: ${data.department}` });

  const rightLines: string[] = [
    `Period: ${formatDate(data.payPeriodStart)} - ${formatDate(data.payPeriodEnd)}`,
    `Pay Date: ${formatDate(data.payDate)}`,
  ];

  let leftY = y + 5;
  let rightY = y + 5;
  doc.setFont('helvetica', 'normal');
  leftLines.forEach((l) => {
    doc.setFont('helvetica', l.bold ? 'bold' : 'normal');
    doc.text(l.text, leftMargin, leftY);
    leftY += 5;
  });
  doc.setFont('helvetica', 'normal');
  rightLines.forEach((l) => {
    doc.text(l, rightCol, rightY);
    rightY += 5;
  });

  y = Math.max(leftY, rightY) + 4;

  {
    // Earnings Section
    doc.setFillColor(240, 240, 240);
    doc.rect(leftMargin, y - 4, pageWidth - leftMargin * 2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.text('EARNINGS', leftMargin + 2, y);
    doc.text('Hours', pageWidth / 2 - 20, y, { align: 'right' });
    doc.text('Current', pageWidth / 2 + 30, y, { align: 'right' });

    y += 8;
    doc.setFont('helvetica', 'normal');

    const addEarningsLine = (label: string, hours: number | null, amount: number) => {
      if (amount > 0 || (hours && hours > 0)) {
        doc.text(label, leftMargin + 2, y);
        if (hours !== null) {
          doc.text(hours.toFixed(2), pageWidth / 2 - 20, y, { align: 'right' });
        }
        doc.text(formatCurrency(amount), pageWidth / 2 + 30, y, { align: 'right' });
        y += 5;
      }
    };

    addEarningsLine('Regular Earnings', data.regularHours, data.regularEarnings);
    addEarningsLine('Overtime Earnings', data.overtimeHours, data.overtimeEarnings);
    addEarningsLine('Vacation Pay', data.vacationHours, data.vacationPay);
    if (data.sickHours > 0) {
      addEarningsLine('Sick Pay', data.sickHours, 0);
    }
    addEarningsLine('Bonus', null, data.bonus);
    addEarningsLine('Commission', null, data.commission);
    addEarningsLine('Other Earnings', null, data.otherEarnings);

    // Gross Pay
    y += 2;
    doc.setFont('helvetica', 'bold');
    doc.text('GROSS PAY', leftMargin + 2, y);
    doc.text(formatCurrency(data.grossPay), pageWidth / 2 + 30, y, { align: 'right' });

    // Deductions Section
    y += 10;
    doc.setFillColor(240, 240, 240);
    doc.rect(leftMargin, y - 4, pageWidth - leftMargin * 2, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.text('DEDUCTIONS', leftMargin + 2, y);
    doc.text('Current', pageWidth / 2 + 30, y, { align: 'right' });
    doc.text('YTD', pageWidth - leftMargin - 5, y, { align: 'right' });

    y += 8;
    doc.setFont('helvetica', 'normal');

    const addDeductionLine = (label: string, current: number, ytd: number) => {
      if (current > 0 || ytd > 0) {
        doc.text(label, leftMargin + 2, y);
        doc.text(formatCurrency(current), pageWidth / 2 + 30, y, { align: 'right' });
        doc.text(formatCurrency(ytd), pageWidth - leftMargin - 5, y, { align: 'right' });
        y += 5;
      }
    };

    addDeductionLine(labels.pensionLabel, data.cppContribution, data.ytdCpp);
    addDeductionLine(labels.socialInsuranceLabel, data.eiPremium, data.ytdEi);
    addDeductionLine(labels.federalTaxLabel, data.federalTax, data.ytdFederalTax);
    if (labels.provincialTaxLabel) {
      addDeductionLine(labels.provincialTaxLabel, data.provincialTax, data.ytdProvincialTax);
    }
    if (data.otherDeductions > 0) {
      addDeductionLine('Other Deductions', data.otherDeductions, 0);
    }

    // Total Deductions
    y += 2;
    doc.setFont('helvetica', 'bold');
    doc.text('TOTAL DEDUCTIONS', leftMargin + 2, y);
    doc.text(formatCurrency(data.totalDeductions), pageWidth / 2 + 30, y, { align: 'right' });

    // Net Pay Section
    y += 12;
    doc.setFillColor(220, 240, 220);
    doc.rect(leftMargin, y - 4, pageWidth - leftMargin * 2, 10, 'F');
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('NET PAY', leftMargin + 2, y + 2);
    doc.text(formatCurrency(data.netPay), pageWidth - leftMargin - 5, y + 2, { align: 'right' });

    // YTD Summary
    y += 18;
    doc.setFontSize(9);
    doc.setFillColor(240, 240, 240);
    doc.rect(leftMargin, y - 4, pageWidth - leftMargin * 2, 7, 'F');
    doc.text('YEAR-TO-DATE SUMMARY', leftMargin + 2, y);

    y += 8;
    doc.setFont('helvetica', 'normal');
    doc.text(`YTD Gross Earnings: ${formatCurrency(data.ytdGross)}`, leftMargin + 2, y);

    y += 5;
    const ytdTotalDeductions = data.ytdCpp + data.ytdEi + data.ytdFederalTax + data.ytdProvincialTax;
    doc.text(`YTD Total Deductions: ${formatCurrency(ytdTotalDeductions)}`, leftMargin + 2, y);

    y += 5;
    doc.text(`YTD Net Pay: ${formatCurrency(data.ytdGross - ytdTotalDeductions)}`, leftMargin + 2, y);
  }

  // Footer with branding
  y = doc.internal.pageSize.getHeight() - 30;

  doc.setFontSize(7);
  doc.setTextColor(100, 100, 100);
  doc.text('Powered By:', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 64, 175);
  doc.text('eFinsuite Globe', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 100, 100);
  doc.text('For more information or clarification email: info@efintax.biz', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setFontSize(6);
  doc.setTextColor(128, 128, 128);
  doc.text('This is an official pay statement. Please retain for your records.', pageWidth / 2, y, { align: 'center' });
  y += 3;
  doc.setTextColor(150, 150, 150);
  doc.text(`Generated: ${new Date().toLocaleDateString('en-CA')}`, pageWidth / 2, y, { align: 'center' });

  doc.setTextColor(0, 0, 0);
  return doc;
}

export function downloadPayStubPdf(data: PayStubData, filename?: string): void {
  const doc = generatePayStubPdf(data);
  const defaultFilename = `paystub_${data.employeeNumber}_${data.payDate}.pdf`;
  doc.save(filename || defaultFilename);
}
