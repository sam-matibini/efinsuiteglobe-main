import { useState, useMemo } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Card } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { 
  Download, 
  FileText, 
  Printer, 
  FileSpreadsheet, 
  Mail, 
  MessageCircle, 
  Share2,
  ArrowLeft,
  Eye
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { format } from 'date-fns';
import { parseLocalDate } from '@/lib/utils';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Database } from '@/integrations/supabase/types';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { getCountryLocalization, getLocaleForCountry } from '@/data/countryLocalizations';
import jsPDF from 'jspdf';
import * as XLSX from 'xlsx';
import { toast } from 'sonner';
import eFinSuiteGlobeLogo from '@/assets/efinsuite-globe-logo.png';
import { copyTextToClipboard, tryOpenInNewTab } from '@/lib/share';
import { useTwilioShare } from '@/hooks/useTwilioShare';
import { buildAddressLines, generatePayStubPdf as buildSharedPayStubPdf, withPayslipBranding, type PayStubData } from '@/lib/generatePayStubPdf';
import { resolveCountryCode } from '@/lib/payroll/countryCode';
import { payslipDeductionLines, payslipEarningLines, payslipEmployerLines, payslipRegionLabel, payslipYtdTotals, type PayslipAmounts } from '@/lib/payroll/payslipLines';
import { applyPayslipYtd, sumPayslipYtd, ytdRowsFor } from '@/lib/payroll/payslipYtd';

type Employee = Database['public']['Tables']['employees']['Row'];

interface EmployeePayHistoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: Employee | null;
}

interface PayStubWithPayRun {
  id: string;
  gross_pay: number | null;
  total_deductions: number | null;
  net_pay: number | null;
  regular_hours: number | null;
  overtime_hours: number | null;
  federal_tax: number | null;
  provincial_tax: number | null;
  cpp_contribution: number | null;
  ei_premium: number | null;
  regular_earnings: number | null;
  overtime_earnings: number | null;
  vacation_pay: number | null;
  vacation_hours?: number | null;
  sick_hours?: number | null;
  bonus?: number | null;
  commission?: number | null;
  other_earnings?: number | null;
  other_deductions?: number | null;
  cpp_employer?: number | null;
  ei_employer?: number | null;
  ytd_gross: number | null;
  ytd_cpp: number | null;
  ytd_ei: number | null;
  ytd_federal_tax: number | null;
  ytd_provincial_tax: number | null;
  employee_mailing_address_line1?: string | null;
  employee_mailing_address_line2?: string | null;
  employee_mailing_city?: string | null;
  employee_mailing_region?: string | null;
  employee_mailing_postal_code?: string | null;
  employee_mailing_country?: string | null;
  employer_mailing_address_line1?: string | null;
  employer_mailing_address_line2?: string | null;
  employer_mailing_city?: string | null;
  employer_mailing_region?: string | null;
  employer_mailing_postal_code?: string | null;
  employer_mailing_country?: string | null;
  created_at: string;
  pay_runs: {
    pay_period_start: string;
    pay_period_end: string;
    pay_date: string;
    status: string;
  };
}

export default function EmployeePayHistoryDialog({ open, onOpenChange, employee }: EmployeePayHistoryDialogProps) {
  const [selectedPayStub, setSelectedPayStub] = useState<PayStubWithPayRun | null>(null);
  const { organization } = useCurrentOrganization();
  const { shareWhatsAppNoRecipient, shareSMSNoRecipient } = useTwilioShare();

  const { data: payStubs, isLoading } = useQuery({
    queryKey: ['employee-pay-history', employee?.id],
    queryFn: async () => {
      if (!employee) return [];
      
      const { data: stubsData, error: stubsError } = await supabase
        .from('pay_stubs')
        .select('id, pay_run_id, gross_pay, total_deductions, net_pay, regular_hours, overtime_hours, federal_tax, provincial_tax, cpp_contribution, ei_premium, regular_earnings, overtime_earnings, vacation_pay, vacation_hours, sick_hours, bonus, commission, other_earnings, other_deductions, cpp_employer, ei_employer, ytd_gross, ytd_cpp, ytd_ei, ytd_federal_tax, ytd_provincial_tax, employee_mailing_address_line1, employee_mailing_address_line2, employee_mailing_city, employee_mailing_region, employee_mailing_postal_code, employee_mailing_country, employer_mailing_address_line1, employer_mailing_address_line2, employer_mailing_city, employer_mailing_region, employer_mailing_postal_code, employer_mailing_country, created_at')
        .eq('employee_id', employee.id)
        .order('created_at', { ascending: false });
      
      if (stubsError) throw stubsError;
      if (!stubsData || stubsData.length === 0) return [];
      
      const payRunIds = [...new Set(stubsData.map(s => s.pay_run_id))];
      
      const { data: payRunsData, error: payRunsError } = await supabase
        .from('pay_runs')
        .select('id, pay_period_start, pay_period_end, pay_date, status')
        .in('id', payRunIds)
        .in('status', ['approved', 'paid']);
      
      if (payRunsError) throw payRunsError;
      
      const payRunMap = new Map(payRunsData?.map(pr => [pr.id, pr]) || []);
      
      const result: PayStubWithPayRun[] = stubsData
        .filter(stub => payRunMap.has(stub.pay_run_id))
        .map(stub => ({
          ...stub,
          pay_runs: payRunMap.get(stub.pay_run_id)!,
        }));
      
      return result;
    },
    enabled: !!employee?.id && open,
  });

  // Get country-based currency formatting
  const countryCode = resolveCountryCode(organization?.country);
  const localization = useMemo(() => getCountryLocalization(countryCode), [countryCode]);
  const locale = useMemo(() => getLocaleForCountry(countryCode), [countryCode]);

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: localization.currency,
    }).format(amount);
  };

  const companyName = organization?.legal_name || organization?.name || 'Company';
  const companyLogo = organization?.payroll_show_logo === false ? undefined : (organization?.payroll_logo_url || organization?.logo_url);

  // One payslip layout for every screen: the shared generator (country labels, logo, naira).
  const toPayStubData = (payStub: PayStubWithPayRun): PayStubData => {
    if (!employee) throw new Error('No employee');
    const payRun = payStub.pay_runs;
    const org = organization;
    return {
      employeeName: `${employee.first_name} ${employee.last_name}`,
      employeeNumber: employee.employee_number,
      department: employee.department || undefined,
      province: payStub.employee_mailing_region || employee.mailing_province || employee.province || '',
      employeeAddressLine1: payStub.employee_mailing_address_line1 || employee.address_line1 || undefined,
      employeeAddressLine2: payStub.employee_mailing_address_line2 || employee.address_line2 || undefined,
      employeeCity: payStub.employee_mailing_city || employee.city || undefined,
      employeeProvince: payStub.employee_mailing_region || employee.mailing_province || employee.province || undefined,
      employeePostalCode: payStub.employee_mailing_postal_code || employee.postal_code || undefined,
      employeeCountry: payStub.employee_mailing_country || employee.country || undefined,
      payPeriodStart: payRun.pay_period_start,
      payPeriodEnd: payRun.pay_period_end,
      payDate: payRun.pay_date,
      regularHours: payStub.regular_hours ?? 0,
      regularEarnings: payStub.regular_earnings ?? 0,
      overtimeHours: payStub.overtime_hours ?? 0,
      overtimeEarnings: payStub.overtime_earnings ?? 0,
      vacationHours: payStub.vacation_hours ?? 0,
      vacationPay: payStub.vacation_pay ?? 0,
      sickHours: payStub.sick_hours ?? 0,
      bonus: payStub.bonus ?? 0,
      commission: payStub.commission ?? 0,
      otherEarnings: payStub.other_earnings ?? 0,
      grossPay: payStub.gross_pay ?? 0,
      cppContribution: payStub.cpp_contribution ?? 0,
      eiPremium: payStub.ei_premium ?? 0,
      federalTax: payStub.federal_tax ?? 0,
      provincialTax: payStub.provincial_tax ?? 0,
      otherDeductions: payStub.other_deductions ?? 0,
      totalDeductions: payStub.total_deductions ?? 0,
      netPay: payStub.net_pay ?? 0,
      ytdGross: payStub.ytd_gross ?? 0,
      ytdCpp: payStub.ytd_cpp ?? 0,
      ytdEi: payStub.ytd_ei ?? 0,
      ytdFederalTax: payStub.ytd_federal_tax ?? 0,
      ytdProvincialTax: payStub.ytd_provincial_tax ?? 0,
      employerPension: payStub.cpp_employer ?? 0,
      employerSocial: payStub.ei_employer ?? 0,
      companyName,
      companyAddressLine1: payStub.employer_mailing_address_line1 || org?.address_line1 || undefined,
      companyAddressLine2: payStub.employer_mailing_address_line2 || org?.address_line2 || undefined,
      companyCity: payStub.employer_mailing_city || org?.city || undefined,
      companyProvince: payStub.employer_mailing_region || org?.province || undefined,
      companyPostalCode: payStub.employer_mailing_postal_code || org?.postal_code || undefined,
      companyCountry: payStub.employer_mailing_country || org?.country || undefined,
      countryCode,
    };
  };

  /** Slip data with line-by-line YTD from this employee's stubs (same year, up to this period). */
  const slipData = (payStub: PayStubWithPayRun): PayStubData => {
    const end = payStub.pay_runs?.pay_period_end;
    const rows = (payStubs ?? []).map((st) => ({ ...st, pay_period_end: st.pay_runs?.pay_period_end, status: st.pay_runs?.status }));
    return applyPayslipYtd(toPayStubData(payStub), end ? sumPayslipYtd(ytdRowsFor(rows, end)) : undefined);
  };

  const generatePayStubPdf = async (payStub: PayStubWithPayRun): Promise<jsPDF> =>
    buildSharedPayStubPdf(await withPayslipBranding(slipData(payStub), organization));

  const handleDownloadPDF = async (payStub: PayStubWithPayRun) => {
    try {
      const doc = await generatePayStubPdf(payStub);
      const payRun = payStub.pay_runs;
      const filename = `PayStub_${employee?.first_name}_${employee?.last_name}_${format(new Date(payRun.pay_date), 'yyyy-MM-dd')}.pdf`;
      doc.save(filename);
      toast.success('Pay stub downloaded');
    } catch (error) {
      toast.error('Failed to generate PDF');
    }
  };

  const handlePrint = async (payStub: PayStubWithPayRun) => {
    try {
      const doc = await generatePayStubPdf(payStub);
      doc.autoPrint();
      const pdfDataUri = doc.output('datauristring');

      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.setAttribute('aria-hidden', 'true');

      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {
          toast.error('Printing failed. Try downloading the PDF instead.');
        } finally {
          setTimeout(() => iframe.remove(), 1000);
        }
      };

      document.body.appendChild(iframe);
      iframe.src = pdfDataUri;
    } catch (error) {
      toast.error('Failed to print');
    }
  };

  const handleExportExcel = (payStub: PayStubWithPayRun) => {
    if (!employee) return;
    
    const payRun = payStub.pay_runs;
    const amounts = slipData(payStub);
    const data: (string | number)[][] = [
      ['Pay Stub - ' + employee.first_name + ' ' + employee.last_name],
      [],
      ['Pay Period', `${format(parseLocalDate(payRun.pay_period_start), 'MMM d, yyyy')} - ${format(parseLocalDate(payRun.pay_period_end), 'MMM d, yyyy')}`],
      ['Pay Date', format(parseLocalDate(payRun.pay_date), 'MMM d, yyyy')],
      ['Currency', localization.currency],
      [],
      ['EARNINGS', 'Current', 'YTD'],
      ...payslipEarningLines(countryCode, amounts).map((l) => [l.label, l.amount, l.ytd ?? '']),
      ['Gross Pay', amounts.grossPay, payslipYtdTotals(countryCode, amounts).gross],
      [],
      ['DEDUCTIONS', 'Current', 'YTD'],
      ...payslipDeductionLines(countryCode, amounts).map((l) => [l.label, l.current, l.ytd ?? '']),
      ['Total Deductions', amounts.totalDeductions, payslipYtdTotals(countryCode, amounts).totalDeductions],
      [],
      ['NET PAY', amounts.netPay, payslipYtdTotals(countryCode, amounts).net],
      ...(payslipEmployerLines(countryCode, amounts).length
        ? [[], ['EMPLOYER CONTRIBUTIONS', 'Current', 'YTD'], ...payslipEmployerLines(countryCode, amounts).map((l) => [l.label, l.amount, l.ytd ?? ''])]
        : []),
    ];

    const ws = XLSX.utils.aoa_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Pay Stub');
    XLSX.writeFile(wb, `PayStub_${employee.first_name}_${employee.last_name}_${format(new Date(payRun.pay_date), 'yyyy-MM-dd')}.xlsx`);
    toast.success('Exported to Excel');
  };

  const handleShareEmail = (payStub: PayStubWithPayRun) => {
    if (!employee) return;
    const payRun = payStub.pay_runs;
    const subject = encodeURIComponent(`Pay Stub - ${format(parseLocalDate(payRun.pay_date), 'MMM d, yyyy')}`);
    const body = encodeURIComponent(
      `Pay Stub for ${employee.first_name} ${employee.last_name}\n\n` +
        `Pay Period: ${format(parseLocalDate(payRun.pay_period_start), 'MMM d')} - ${format(parseLocalDate(payRun.pay_period_end), 'MMM d, yyyy')}\n` +
        `Pay Date: ${format(parseLocalDate(payRun.pay_date), 'MMM d, yyyy')}\n` +
        `Gross Pay: ${formatCurrency(payStub.gross_pay ?? 0)}\n` +
        `Total Deductions: ${formatCurrency(payStub.total_deductions ?? 0)}\n` +
        `Net Pay: ${formatCurrency(payStub.net_pay ?? 0)}\n\n` +
        `Powered by eFinsuite Globe`
    );

    // mailto works best via location.href (avoids popup blockers)
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
    toast.success('Opening email client...');
  };

  const handleShareWhatsApp = async (payStub: PayStubWithPayRun) => {
    if (!employee) return;
    const payRun = payStub.pay_runs;
    const rawMessage =
      `*Pay Stub - ${employee.first_name} ${employee.last_name}*\n\n` +
      `📅 Pay Period: ${format(parseLocalDate(payRun.pay_period_start), 'MMM d')} - ${format(parseLocalDate(payRun.pay_period_end), 'MMM d, yyyy')}\n` +
      `💵 Net Pay: ${formatCurrency(payStub.net_pay ?? 0)}\n\n` +
      `_Powered by eFinsuite Globe_`;

    // Use Twilio hook (tries backend, falls back to wa.me)
    await shareWhatsAppNoRecipient(rawMessage);
  };

  const handleShareGoogleChat = async (payStub: PayStubWithPayRun) => {
    if (!employee) return;
    const payRun = payStub.pay_runs;
    const text =
      `Pay Stub - ${employee.first_name} ${employee.last_name}\n` +
      `Pay Period: ${format(parseLocalDate(payRun.pay_period_start), 'MMM d')} - ${format(parseLocalDate(payRun.pay_period_end), 'MMM d, yyyy')}\n` +
      `Net Pay: ${formatCurrency(payStub.net_pay ?? 0)}\n` +
      `Powered by eFinsuite Globe`;

    const copied = await copyTextToClipboard(text);
    toast[copied ? 'success' : 'error'](
      copied ? 'Copied to clipboard for Google Chat' : 'Failed to copy to clipboard'
    );
  };

  const handleShareSMS = async (payStub: PayStubWithPayRun) => {
    if (!employee) return;
    const payRun = payStub.pay_runs;
    const rawMessage =
      `Pay Stub - ${employee.first_name} ${employee.last_name}. ` +
      `Pay Date: ${format(new Date(payRun.pay_date), 'MMM d')}. ` +
      `Net Pay: ${formatCurrency(payStub.net_pay ?? 0)}`;

    // Use Twilio hook (tries backend, falls back to sms: app)
    await shareSMSNoRecipient(rawMessage);
  };


  if (!employee) return null;

  // View individual paystub
  if (selectedPayStub) {
    const payRun = selectedPayStub.pay_runs;
    const selectedAmounts: PayslipAmounts | null = slipData(selectedPayStub);
    const selectedTotals = payslipYtdTotals(countryCode, selectedAmounts);
    const org = organization as any;
    const employerAddressLines = buildAddressLines({
      line1: selectedPayStub.employer_mailing_address_line1 || org?.address_line1 || undefined,
      line2: selectedPayStub.employer_mailing_address_line2 || org?.address_line2 || undefined,
      city: selectedPayStub.employer_mailing_city || org?.city || undefined,
      region: selectedPayStub.employer_mailing_region || org?.province || undefined,
      postalCode: selectedPayStub.employer_mailing_postal_code || org?.postal_code || undefined,
      country: selectedPayStub.employer_mailing_country || (typeof org?.country === 'string' ? org.country : org?.country?.name) || undefined,
    });
    const employeeAddressLines = buildAddressLines({
      line1: selectedPayStub.employee_mailing_address_line1 || employee.address_line1 || undefined,
      line2: selectedPayStub.employee_mailing_address_line2 || employee.address_line2 || undefined,
      city: selectedPayStub.employee_mailing_city || employee.city || undefined,
      region: selectedPayStub.employee_mailing_region || employee.mailing_province || employee.province || undefined,
      postalCode: selectedPayStub.employee_mailing_postal_code || employee.postal_code || undefined,
      country: selectedPayStub.employee_mailing_country || employee.country || undefined,
    });
    return (
      <Dialog open={open} onOpenChange={(isOpen) => {
        if (!isOpen) setSelectedPayStub(null);
        onOpenChange(isOpen);
      }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-4">
              <Button variant="ghost" size="icon" onClick={() => setSelectedPayStub(null)}>
                <ArrowLeft className="w-4 h-4" />
              </Button>
              <DialogTitle>
                Pay Stub - {employee.first_name} {employee.last_name}
              </DialogTitle>
            </div>
          </DialogHeader>
          
          <Card className="p-6">
            {/* Company Header */}
            <div className="flex items-start justify-between gap-6 mb-6">
              <div>
                <h2 className="text-xl font-bold">{companyName}</h2>
                <p className="text-sm text-muted-foreground">EMPLOYEE PAY STUB</p>
              </div>
              <div className="text-right text-sm text-muted-foreground leading-relaxed">
                <p className="font-medium text-foreground">{companyName}</p>
                {employerAddressLines.map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            </div>
            
            <Separator className="my-4" />
            
            {/* Employee & Pay Period */}
            <div className="grid grid-cols-2 gap-6 mb-6">
              <div>
                <h3 className="font-semibold mb-2">Employee Information</h3>
                <p className="text-sm">Name: {employee.first_name} {employee.last_name}</p>
                {employeeAddressLines.map((line) => (
                  <p key={line} className="text-sm text-muted-foreground">{line}</p>
                ))}
                <p className="text-sm">Employee #: {employee.employee_number}</p>
                <p className="text-sm">{payslipRegionLabel(countryCode)}: {selectedPayStub.employee_mailing_region || employee.mailing_province || employee.province}</p>
                <p className="text-sm">Department: {employee.department || '-'}</p>
              </div>
              <div>
                <h3 className="font-semibold mb-2">Pay Period</h3>
                <p className="text-sm">Period: {format(parseLocalDate(payRun.pay_period_start), 'MMM d')} - {format(parseLocalDate(payRun.pay_period_end), 'MMM d, yyyy')}</p>
                <p className="text-sm">Pay Date: {format(parseLocalDate(payRun.pay_date), 'MMM d, yyyy')}</p>
              </div>
            </div>
            
            <Separator className="my-4" />
            
            {/* Earnings */}
            <div className="mb-6">
              <h3 className="font-semibold bg-muted px-3 py-2 rounded-t">EARNINGS</h3>
              <div className="border border-t-0 rounded-b p-3 space-y-2">
                <div className="flex justify-between text-sm text-muted-foreground border-b pb-1">
                  <span></span>
                  <div className="flex gap-8">
                    <span className="w-28 text-right">Current</span>
                    <span className="w-28 text-right">YTD</span>
                  </div>
                </div>
                {payslipEarningLines(countryCode, selectedAmounts!).map((l) => (
                  <div key={l.label} className="flex justify-between">
                    <span>{l.label}</span>
                    <div className="flex gap-8">
                      <span className="font-mono w-28 text-right">{formatCurrency(l.amount)}</span>
                      <span className="font-mono w-28 text-right text-muted-foreground">{l.ytd !== undefined ? formatCurrency(l.ytd) : '—'}</span>
                    </div>
                  </div>
                ))}
                <Separator />
                <div className="flex justify-between font-semibold">
                  <span>GROSS PAY</span>
                  <div className="flex gap-8">
                    <span className="font-mono w-28 text-right">{formatCurrency(selectedPayStub.gross_pay ?? 0)}</span>
                    <span className="font-mono w-28 text-right">{formatCurrency(selectedTotals.gross)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Deductions */}
            <div className="mb-6">
              <h3 className="font-semibold bg-muted px-3 py-2 rounded-t">DEDUCTIONS</h3>
              <div className="border border-t-0 rounded-b p-3 space-y-2">
                <div className="flex justify-between text-sm text-muted-foreground border-b pb-1">
                  <span></span>
                  <div className="flex gap-8">
                    <span className="w-28 text-right">Current</span>
                    <span className="w-28 text-right">YTD</span>
                  </div>
                </div>
                {payslipDeductionLines(countryCode, selectedAmounts!).map((l) => (
                  <div key={l.label} className="flex justify-between">
                    <span>{l.label}</span>
                    <div className="flex gap-8">
                      <span className="font-mono w-28 text-right">{formatCurrency(l.current)}</span>
                      <span className="font-mono w-28 text-right">{l.ytd !== undefined ? formatCurrency(l.ytd) : ''}</span>
                    </div>
                  </div>
                ))}
                <Separator />
                <div className="flex justify-between font-semibold">
                  <span>TOTAL DEDUCTIONS</span>
                  <div className="flex gap-8">
                    <span className="font-mono w-28 text-right">{formatCurrency(selectedPayStub.total_deductions ?? 0)}</span>
                    <span className="font-mono w-28 text-right">{formatCurrency(selectedTotals.totalDeductions)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Net Pay */}
            <div className="bg-success/10 rounded-lg p-4 mb-6">
              <div className="flex justify-between items-center">
                <span className="text-lg font-bold">NET PAY</span>
                <span className="text-2xl font-bold text-success">{formatCurrency(selectedPayStub.net_pay ?? 0)}</span>
              </div>
            </div>
            
            {/* Employer contributions (Nigeria) */}
            {payslipEmployerLines(countryCode, selectedAmounts!).length > 0 && (
              <div className="mb-6">
                <h3 className="font-semibold bg-muted px-3 py-2 rounded-t">EMPLOYER CONTRIBUTIONS <span className="text-xs font-normal text-muted-foreground">(not deducted from pay)</span></h3>
                <div className="border border-t-0 rounded-b p-3 space-y-2">
                  {payslipEmployerLines(countryCode, selectedAmounts!).map((l) => (
                    <div key={l.label} className="flex justify-between">
                      <span>{l.label}</span>
                      <div className="flex gap-8">
                        <span className="font-mono w-28 text-right">{formatCurrency(l.amount)}</span>
                        <span className="font-mono w-28 text-right text-muted-foreground">{l.ytd !== undefined ? formatCurrency(l.ytd) : '—'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* YTD Summary */}
            <div className="mb-6">
              <h3 className="font-semibold bg-muted px-3 py-2 rounded-t">YEAR-TO-DATE SUMMARY</h3>
              <div className="border border-t-0 rounded-b p-3">
                <div className="grid grid-cols-3 gap-4 text-sm">
                  <div>
                    <span className="text-muted-foreground">YTD Gross:</span>
                    <span className="font-mono ml-2">{formatCurrency(selectedPayStub.ytd_gross ?? 0)}</span>
                  </div>
                  {payslipDeductionLines(countryCode, selectedAmounts!).filter((l) => l.ytd !== undefined).map((l) => (
                    <div key={l.label}>
                      <span className="text-muted-foreground">YTD {l.label}:</span>
                      <span className="font-mono ml-2">{formatCurrency(l.ytd ?? 0)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Branding Footer */}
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
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            Pay History - {employee.first_name} {employee.last_name}
          </DialogTitle>
        </DialogHeader>
        
        {isLoading ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : !payStubs || payStubs.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            <FileText className="w-12 h-12 mx-auto mb-4 opacity-50" />
            <p>No pay history found for this employee.</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>Pay Period</TableHead>
                <TableHead>Pay Date</TableHead>
                <TableHead className="text-right">Gross Pay</TableHead>
                <TableHead className="text-right">Deductions</TableHead>
                <TableHead className="text-right">Net Pay</TableHead>
                <TableHead className="text-center">Status</TableHead>
                <TableHead className="text-center">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payStubs.map((payStub) => {
                const payRun = payStub.pay_runs;
                return (
                  <TableRow key={payStub.id}>
                    <TableCell>
                      {format(parseLocalDate(payRun.pay_period_start), 'MMM d')} - {format(parseLocalDate(payRun.pay_period_end), 'MMM d, yyyy')}
                    </TableCell>
                    <TableCell>
                      {format(parseLocalDate(payRun.pay_date), 'MMM d, yyyy')}
                    </TableCell>
                    <TableCell className="text-right font-mono">
                      {formatCurrency(payStub.gross_pay ?? 0)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">
                      {formatCurrency(payStub.total_deductions ?? 0)}
                    </TableCell>
                    <TableCell className="text-right font-mono font-semibold">
                      {formatCurrency(payStub.net_pay ?? 0)}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge variant={payRun.status === 'paid' ? 'default' : 'secondary'}>
                        {payRun.status === 'paid' ? 'Paid' : 'Approved'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedPayStub(payStub)}
                          title="View Paystub"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDownloadPDF(payStub)}
                          title="Download PDF"
                        >
                          <Download className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handlePrint(payStub)}
                          title="Print"
                        >
                          <Printer className="w-4 h-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}
