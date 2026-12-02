import { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { 
  Printer, 
  FileText, 
  FileSpreadsheet, 
  Mail, 
  MessageCircle,
  Share2,
  Download
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from 'sonner';
import jsPDF from 'jspdf';
import * as XLSX from 'xlsx';
import eFinSuiteGlobeLogo from '@/assets/efinsuite-globe-logo.png';
import { copyTextToClipboard, tryOpenInNewTab } from '@/lib/share';
import { useTwilioShare } from '@/hooks/useTwilioShare';
import { buildAddressLines, generatePayStubPdf, loadImageAsDataUrl } from '@/lib/generatePayStubPdf';
import { firstCountryCode } from '@/lib/payroll/countryCode';
import { payslipDeductionLines, payslipEarningLines, payslipEmployerLines, payslipExcelRow, payslipRegionLabel, payslipYtdTotals, type PayslipAmounts } from '@/lib/payroll/payslipLines';
import { useCurrencyFormatter } from '@/hooks/useCurrencyFormatter';

interface PayStubData {
  id: string;
  employeeName: string;
  employeeNumber: string;
  department?: string;
  province?: string;
  employeeAddressLine1?: string;
  employeeAddressLine2?: string;
  employeeCity?: string;
  employeeProvince?: string;
  employeePostalCode?: string;
  employeeCountry?: string;
  companyAddressLine1?: string;
  companyAddressLine2?: string;
  companyCity?: string;
  companyProvince?: string;
  companyPostalCode?: string;
  companyCountry?: string;
  payPeriodStart: string;
  payPeriodEnd: string;
  payDate: string;
  regularHours: number;
  regularEarnings: number;
  overtimeHours: number;
  overtimeEarnings: number;
  vacationPay: number;
  grossPay: number;
  cppContribution: number;
  eiPremium: number;
  federalTax: number;
  provincialTax: number;
  otherDeductions: number;
  totalDeductions: number;
  netPay: number;
  ytdGross: number;
  ytdCpp: number;
  ytdEi: number;
  ytdFederalTax: number;
  ytdProvincialTax: number;
  ytdTax?: number; // Combined Federal + Provincial Tax YTD
  ytdNetPay?: number; // Net Pay YTD
  bonus?: number;
  commission?: number; // Nigeria: incentive
  otherEarnings?: number;
  employerPension?: number;
  employerSocial?: number;
  ytdEarnings?: PayslipAmounts['ytdEarnings'];
  ytdOtherDeductions?: number;
  ytdTotalDeductions?: number;
  ytdEmployerPension?: number;
  ytdEmployerSocial?: number;
  advanceOvertime?: number;
  advanceOtherEarnings?: number;
  advanceRecovery?: number;
  ytdAdvanceRecovery?: number;
  earningsBreakdown?: PayslipAmounts['earningsBreakdown'];
  adHocEarnings?: PayslipAmounts['adHocEarnings'];
  deductionDetails?: PayslipAmounts['deductionDetails'];
  ytdDeductionDetails?: PayslipAmounts['ytdDeductionDetails'];
}

interface PaystubViewerProps {
  payStub: PayStubData;
  companyName: string;
  companyLogo?: string | null;
  currencyCode?: string;
  locale?: string;
  /** ISO country of the employer; resolved from the stub addresses when omitted. */
  countryCode?: string;
}

export function PaystubViewer({ payStub, companyName, companyLogo, currencyCode, locale, countryCode }: PaystubViewerProps) {
  const country = countryCode || firstCountryCode([payStub.companyCountry, payStub.employeeCountry], 'CA');
  const earningLines = payslipEarningLines(country, payStub);
  const deductionLines = payslipDeductionLines(country, payStub);
  const employerLines = payslipEmployerLines(country, payStub);
  const ytdTotals = payslipYtdTotals(country, payStub);
  const [isPrinting, setIsPrinting] = useState(false);
  const { shareWhatsAppNoRecipient, shareSMSNoRecipient } = useTwilioShare();
  const { currencyCode: orgCurrency, locale: orgLocale } = useCurrencyFormatter();
  const activeCurrency = currencyCode ?? orgCurrency ?? 'CAD';
  const activeLocale = locale ?? orgLocale ?? 'en-CA';

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat(activeLocale, {
      style: 'currency',
      currency: activeCurrency,
      minimumFractionDigits: 2,
    }).format(value);
  };

  const formatDate = (dateStr: string) => {
    const [year, month, day] = dateStr.split('-').map(Number);
    return new Intl.DateTimeFormat(activeLocale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(year, month - 1, day));
  };

  const employeeAddressLines = buildAddressLines({
    line1: payStub.employeeAddressLine1,
    line2: payStub.employeeAddressLine2,
    city: payStub.employeeCity,
    region: payStub.employeeProvince,
    postalCode: payStub.employeePostalCode,
    country: payStub.employeeCountry,
  });

  const employerAddressLines = buildAddressLines({
    line1: payStub.companyAddressLine1,
    line2: payStub.companyAddressLine2,
    city: payStub.companyCity,
    region: payStub.companyProvince,
    postalCode: payStub.companyPostalCode,
    country: payStub.companyCountry,
  });

  const generatePdf = async (): Promise<jsPDF> => {
    const logoDataUrl = await loadImageAsDataUrl(companyLogo || undefined);
    return generatePayStubPdf({
      employeeName: payStub.employeeName,
      employeeNumber: payStub.employeeNumber,
      department: payStub.department,
      province: payStub.province || payStub.employeeProvince || 'ON',
      employeeAddressLine1: payStub.employeeAddressLine1,
      employeeAddressLine2: payStub.employeeAddressLine2,
      employeeCity: payStub.employeeCity,
      employeeProvince: payStub.employeeProvince,
      employeePostalCode: payStub.employeePostalCode,
      employeeCountry: payStub.employeeCountry,
      payPeriodStart: payStub.payPeriodStart,
      payPeriodEnd: payStub.payPeriodEnd,
      payDate: payStub.payDate,
      regularHours: payStub.regularHours,
      regularEarnings: payStub.regularEarnings,
      overtimeHours: payStub.overtimeHours,
      overtimeEarnings: payStub.overtimeEarnings,
      vacationHours: 0,
      vacationPay: payStub.vacationPay,
      sickHours: 0,
      bonus: payStub.bonus ?? 0,
      commission: payStub.commission ?? 0,
      otherEarnings: payStub.otherEarnings ?? 0,
      grossPay: payStub.grossPay,
      cppContribution: payStub.cppContribution,
      eiPremium: payStub.eiPremium,
      federalTax: payStub.federalTax,
      provincialTax: payStub.provincialTax,
      otherDeductions: payStub.otherDeductions,
      totalDeductions: payStub.totalDeductions,
      netPay: payStub.netPay,
      ytdGross: payStub.ytdGross,
      ytdCpp: payStub.ytdCpp,
      ytdEi: payStub.ytdEi,
      ytdFederalTax: payStub.ytdFederalTax,
      ytdProvincialTax: payStub.ytdProvincialTax,
      companyName,
      companyAddressLine1: payStub.companyAddressLine1,
      companyAddressLine2: payStub.companyAddressLine2,
      companyCity: payStub.companyCity,
      companyProvince: payStub.companyProvince,
      companyPostalCode: payStub.companyPostalCode,
      companyCountry: payStub.companyCountry,
      employerPension: payStub.employerPension,
      employerSocial: payStub.employerSocial,
      ytdEarnings: payStub.ytdEarnings,
      ytdOtherDeductions: payStub.ytdOtherDeductions,
      ytdTotalDeductions: payStub.ytdTotalDeductions,
      ytdNetPay: payStub.ytdNetPay,
      ytdEmployerPension: payStub.ytdEmployerPension,
      ytdEmployerSocial: payStub.ytdEmployerSocial,
      advanceOvertime: payStub.advanceOvertime,
      advanceOtherEarnings: payStub.advanceOtherEarnings,
      advanceRecovery: payStub.advanceRecovery,
      ytdAdvanceRecovery: payStub.ytdAdvanceRecovery,
      earningsBreakdown: payStub.earningsBreakdown,
      adHocEarnings: payStub.adHocEarnings,
      deductionDetails: payStub.deductionDetails,
      ytdDeductionDetails: payStub.ytdDeductionDetails,
      countryCode: country,
      logoDataUrl,
      logoMimeType: 'PNG',
    });
  };

  const handlePrint = async () => {
    setIsPrinting(true);
    try {
      const doc = await generatePdf();
      doc.autoPrint();
      const blob = doc.output('blob');
      const url = URL.createObjectURL(blob);
      const printWindow = window.open(url, '_blank', 'noopener,noreferrer');
      if (!printWindow) {
        // Popup blocked — fall back to direct download so the user can print locally
        const filename = `paystub_${payStub.employeeNumber}_${payStub.payDate}.pdf`;
        doc.save(filename);
        toast.message('Pop-up blocked — PDF downloaded instead. Open it to print.');
      }
      // Revoke after the new tab has had time to load the blob
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      toast.error('Failed to generate print document');
    } finally {
      setIsPrinting(false);
    }
  };


  const handleExportPDF = async () => {
    try {
      const doc = await generatePdf();
      const filename = `paystub_${payStub.employeeNumber}_${payStub.payDate}.pdf`;
      doc.save(filename);
      toast.success('PDF exported successfully');
    } catch (error) {
      toast.error('Failed to export PDF');
    }
  };

  const handleExportExcel = () => {
    
    const data = [{
      'Employee Name': payStub.employeeName,
      'Employee #': payStub.employeeNumber,
      'Pay Period Start': payStub.payPeriodStart,
      'Pay Period End': payStub.payPeriodEnd,
      'Pay Date': payStub.payDate,
      ...(country === 'NG' ? {} : { 'Regular Hours': payStub.regularHours, 'Overtime Hours': payStub.overtimeHours }),
      ...payslipExcelRow(country, payStub),
    }];

    const worksheet = XLSX.utils.json_to_sheet(data);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Pay Stub');
    
    const filename = `paystub_${payStub.employeeNumber}_${payStub.payDate}.xlsx`;
    XLSX.writeFile(workbook, filename);
    toast.success('Excel exported successfully');
  };

  const handleShareEmail = () => {
    const subject = encodeURIComponent(`Pay Stub - ${payStub.employeeName} - ${formatDate(payStub.payDate)}`);
    const body = encodeURIComponent(
      `Pay Statement\n\n` +
        `Employee: ${payStub.employeeName}\n` +
        `Pay Period: ${formatDate(payStub.payPeriodStart)} - ${formatDate(payStub.payPeriodEnd)}\n` +
        `Pay Date: ${formatDate(payStub.payDate)}\n\n` +
        `Gross Pay: ${formatCurrency(payStub.grossPay)}\n` +
        `Deductions: ${formatCurrency(payStub.totalDeductions)}\n` +
        `Net Pay: ${formatCurrency(payStub.netPay)}\n`
    );

    window.location.href = `mailto:?subject=${subject}&body=${body}`;
    toast.success('Opening email client...');
  };

  const handleShareWhatsApp = async () => {
    const rawText =
      `*Pay Statement*\n\n` +
      `Employee: ${payStub.employeeName}\n` +
      `Pay Period: ${formatDate(payStub.payPeriodStart)} - ${formatDate(payStub.payPeriodEnd)}\n` +
      `Pay Date: ${formatDate(payStub.payDate)}\n\n` +
      `Gross Pay: ${formatCurrency(payStub.grossPay)}\n` +
      `Deductions: ${formatCurrency(payStub.totalDeductions)}\n` +
      `*Net Pay: ${formatCurrency(payStub.netPay)}*`;

    // Uses Twilio hook with fallback
    await shareWhatsAppNoRecipient(rawText);
  };

  const handleShareSMS = async () => {
    const rawText =
      `Pay Stub - ${payStub.employeeName}. ` +
      `Pay Date: ${formatDate(payStub.payDate)}. ` +
      `Net Pay: ${formatCurrency(payStub.netPay)}`;

    // Uses Twilio hook with fallback
    await shareSMSNoRecipient(rawText);
  };

  const handleShareGoogleChat = async () => {
    const rawText =
      `Pay Statement\n\n` +
      `Employee: ${payStub.employeeName}\n` +
      `Pay Period: ${formatDate(payStub.payPeriodStart)} - ${formatDate(payStub.payPeriodEnd)}\n` +
      `Pay Date: ${formatDate(payStub.payDate)}\n\n` +
      `Gross Pay: ${formatCurrency(payStub.grossPay)}\n` +
      `Deductions: ${formatCurrency(payStub.totalDeductions)}\n` +
      `Net Pay: ${formatCurrency(payStub.netPay)}`;

    const copied = await copyTextToClipboard(rawText);
    toast[copied ? 'success' : 'error'](
      copied ? 'Copied to clipboard for Google Chat' : 'Failed to copy to clipboard'
    );
  };

  return (
    <Card className="p-6 border rounded-lg">
      {/* Header with employer mailing address */}
      <div className="flex items-start justify-between gap-6 mb-4">
        <div>
          {companyLogo && (
            <img src={companyLogo} alt="Company Logo" className="h-12 object-contain mb-2" />
          )}
          <h2 className="text-xl font-bold text-primary">{companyName}</h2>
          <p className="text-muted-foreground text-sm">Pay Statement</p>
        </div>
        <div className="text-right text-sm text-muted-foreground leading-relaxed">
          <p className="font-medium text-foreground">{companyName}</p>
          {employerAddressLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </div>
      
      <Separator className="my-4" />
      
      {/* Employee & Pay Period Info */}
      <div className="flex justify-between items-start gap-6 mb-4">
        <div>
          <p className="font-semibold">{payStub.employeeName}</p>
          {employeeAddressLines.map((line) => (
            <p key={line} className="text-sm text-muted-foreground">{line}</p>
          ))}
          <p className="text-sm text-muted-foreground">Employee #: {payStub.employeeNumber}</p>
          {payStub.province && <p className="text-sm text-muted-foreground">{payslipRegionLabel(country)}: {payStub.province}</p>}
        </div>
        <div className="text-right">
          <p className="text-sm">Pay Period: {formatDate(payStub.payPeriodStart)} - {formatDate(payStub.payPeriodEnd)}</p>
          <p className="text-sm">Pay Date: {formatDate(payStub.payDate)}</p>
        </div>
      </div>
      
      {/* Earnings & deductions: Current and Year to date */}
      {([
        { title: 'Earnings', rows: earningLines.map((l) => ({ label: `${l.label}${l.hours ? ` (${l.hours}h)` : ''}`, current: l.amount, ytd: l.ytd })), total: { label: 'Gross Pay', current: payStub.grossPay, ytd: ytdTotals.gross } },
        { title: 'Deductions', rows: deductionLines.map((l) => ({ label: l.label, current: l.current, ytd: l.ytd })), total: { label: 'Total Deductions', current: payStub.totalDeductions, ytd: ytdTotals.totalDeductions } },
      ] as const).map((section) => (
        <div key={section.title} className="mb-4 overflow-hidden rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-slate-800 text-white">
              <tr>
                <th className="px-3 py-2 text-left font-semibold uppercase tracking-wide text-xs">{section.title}</th>
                <th className="px-3 py-2 text-right font-semibold text-xs w-36">Current</th>
                <th className="px-3 py-2 text-right font-semibold text-xs w-36">Year to date</th>
              </tr>
            </thead>
            <tbody>
              {section.rows.map((r, i) => (
                <tr key={r.label} className={i % 2 ? 'bg-muted/40' : ''}>
                  <td className="px-3 py-1.5">{r.label}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatCurrency(r.current)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{r.ytd !== undefined ? formatCurrency(r.ytd) : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-muted font-semibold">
              <tr>
                <td className="px-3 py-2 uppercase text-xs tracking-wide">{section.total.label}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(section.total.current)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(section.total.ytd)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      ))}

      {/* Net Pay */}
      <div className="bg-muted/50 p-4 rounded-lg mb-4">
        <div className="flex justify-between items-center">
          <span className="font-semibold">Net Pay</span>
          <div className="text-right">
            <span className="text-2xl font-bold text-success">{formatCurrency(payStub.netPay)}</span>
            <p className="text-xs text-muted-foreground">Year to date {formatCurrency(ytdTotals.net)}</p>
          </div>
        </div>
      </div>
      
      {/* Employer contributions (Nigeria) */}
      {employerLines.length > 0 && (
        <div className="mb-6 overflow-hidden rounded-md border">
          <table className="w-full text-sm text-muted-foreground">
            <thead className="bg-muted">
              <tr>
                <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-foreground">Employer contributions <span className="normal-case font-normal">(not deducted from pay)</span></th>
                <th className="px-3 py-2 text-right text-xs font-semibold w-36 text-foreground">Current</th>
                <th className="px-3 py-2 text-right text-xs font-semibold w-36 text-foreground">Year to date</th>
              </tr>
            </thead>
            <tbody>
              {employerLines.map((l) => (
                <tr key={l.label}>
                  <td className="px-3 py-1.5">{l.label}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatCurrency(l.amount)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{l.ytd !== undefined ? formatCurrency(l.ytd) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      
      {/* Action Buttons */}
      <div className="flex justify-center gap-2">
        <Button variant="outline" size="sm" onClick={handlePrint} disabled={isPrinting}>
          <Printer className="w-4 h-4 mr-2" />
          Print
        </Button>
        
        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 border border-input bg-background hover:bg-accent hover:text-accent-foreground h-9 px-3">
            <Share2 className="w-4 h-4 mr-2" />
            View & Share
          </DropdownMenuTrigger>

          <DropdownMenuContent align="center">
            <DropdownMenuItem onClick={handleExportPDF}>
              <FileText className="w-4 h-4 mr-2" />
              Export PDF
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleExportExcel}>
              <FileSpreadsheet className="w-4 h-4 mr-2" />
              Export Excel
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleShareEmail}>
              <Mail className="w-4 h-4 mr-2" />
              Share via Email
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleShareWhatsApp}>
              <MessageCircle className="w-4 h-4 mr-2" />
              Share via WhatsApp
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleShareSMS}>
              <MessageCircle className="w-4 h-4 mr-2" />
              Share via SMS
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleShareGoogleChat}>
              <MessageCircle className="w-4 h-4 mr-2" />
              Copy for Google Chat
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      
      {/* Footer */}
      <Separator className="my-4" />
      <div className="text-center text-xs text-muted-foreground space-y-2">
        <p className="text-[10px]">Powered By:</p>
        <img 
          src={eFinSuiteGlobeLogo} 
          alt="eFinsuite Globe" 
          className="h-10 w-10 mx-auto object-contain"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
        <p className="font-semibold text-primary">eFinsuite Globe</p>
        <p>For more information or clarification email: <a href="mailto:info@efintax.biz" className="text-primary hover:underline">info@efintax.biz</a></p>
      </div>
    </Card>
  );
}
