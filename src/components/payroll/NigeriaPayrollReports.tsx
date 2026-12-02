/**
 * Nigeria payroll reports: SIRS, PenCom, external accountant and management.
 * Each report has its own period picker and can be previewed or downloaded as
 * Excel or PDF.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, Building2, Calculator, Eye, FileSpreadsheet, FileText, Landmark, Loader2, PieChart, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { getDocumentLogoUrl } from '@/lib/getDocumentLogo';
import { loadLogoDataUrl } from '@/lib/sales/statementExport';
import {
  buildNgPayrollReport,
  NG_PAYROLL_REPORTS,
  NG_REPORT_GROUPS,
  type NgPeriodKind,
  type NgReport,
  type NgReportDef,
  type NgReportGroup,
  type NgReportPeriod,
} from '@/lib/payroll/ngPayrollReports';
import { loadNgReportData } from '@/lib/payroll/ngReportData';
import { downloadNgReportPdf, downloadNgReportWorkbook, formatNgCell, type NgReportOrg } from '@/lib/payroll/ngReportExport';
import { cn } from '@/lib/utils';

const GROUP_ICONS: Record<NgReportGroup, typeof Landmark> = { sirs: Landmark, pencom: Building2, accountant: Scale, management: PieChart };

const pad = (v: number) => String(v).padStart(2, '0');
const today = new Date();
const thisMonth = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
const lastMonth = (() => {
  const d = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
})();
const lastDayOf = (ym: string) => `${ym}-${pad(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate())}`;

interface PeriodState { month: string; year: string; fromMonth: string; toMonth: string }

function periodFor(kind: NgPeriodKind, s: PeriodState): NgReportPeriod {
  if (kind === 'month') return { from: `${s.month}-01`, to: lastDayOf(s.month) };
  if (kind === 'year') return { from: `${s.year}-01-01`, to: `${s.year}-12-31` };
  const [a, b] = s.fromMonth <= s.toMonth ? [s.fromMonth, s.toMonth] : [s.toMonth, s.fromMonth];
  return { from: `${a}-01`, to: lastDayOf(b) };
}

function PeriodPicker({ kind, value, onChange }: { kind: NgPeriodKind; value: PeriodState; onChange: (v: PeriodState) => void }) {
  const years = [0, 1, 2, 3].map((d) => String(today.getFullYear() - d));
  if (kind === 'month') {
    return <Input type="month" value={value.month} max={thisMonth} onChange={(e) => e.target.value && onChange({ ...value, month: e.target.value })} className="h-9 w-40" aria-label="Month" />;
  }
  if (kind === 'year') {
    return (
      <Select value={value.year} onValueChange={(year) => onChange({ ...value, year })}>
        <SelectTrigger className="h-9 w-28" aria-label="Year"><SelectValue /></SelectTrigger>
        <SelectContent>{years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
      </Select>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <Input type="month" value={value.fromMonth} max={thisMonth} onChange={(e) => e.target.value && onChange({ ...value, fromMonth: e.target.value })} className="h-9 w-36" aria-label="From month" />
      <span className="text-xs text-muted-foreground">to</span>
      <Input type="month" value={value.toMonth} max={thisMonth} onChange={(e) => e.target.value && onChange({ ...value, toMonth: e.target.value })} className="h-9 w-36" aria-label="To month" />
    </div>
  );
}

function ReportPreview({ report, open, onOpenChange, onExcel, onPdf, busy }: {
  report: NgReport | null; open: boolean; onOpenChange: (o: boolean) => void; onExcel: () => void; onPdf: () => void; busy: boolean;
}) {
  if (!report) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[1200px] max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle>{report.title}</DialogTitle>
          <DialogDescription>{report.periodLabel} · For {report.authority}{report.dueNote ? ` · ${report.dueNote}` : ''}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-auto space-y-5 pr-1">
          <p className="text-xs text-muted-foreground"><span className="font-medium">Legal basis:</span> {report.legalBasis}</p>
          {report.warnings.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 space-y-1">
              {report.warnings.map((w) => <p key={w} className="flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />{w}</p>)}
            </div>
          )}
          {report.tables.map((t, ti) => (
            <div key={`${t.title}-${ti}`}>
              {t.title && <h4 className="text-sm font-semibold mb-1.5">{t.title}</h4>}
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-slate-800 text-white">
                    <tr>{t.columns.map((c) => <th key={c.key} className={cn('px-2.5 py-2 font-semibold whitespace-nowrap', c.type && c.type !== 'text' && c.type !== 'date' ? 'text-right' : 'text-left')}>{c.label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {t.rows.length === 0 && <tr><td colSpan={t.columns.length} className="px-3 py-4 text-center text-muted-foreground">No data for this period.</td></tr>}
                    {t.rows.map((r, i) => (
                      <tr key={i} className={i % 2 ? 'bg-muted/40' : ''}>
                        {t.columns.map((c) => <td key={c.key} className={cn('px-2.5 py-1.5 whitespace-nowrap', c.type && c.type !== 'text' && c.type !== 'date' ? 'text-right tabular-nums' : '')}>{formatNgCell(r[c.key] ?? null, c)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                  {t.totals && (
                    <tfoot className="bg-muted font-semibold">
                      <tr>{t.columns.map((c) => <td key={c.key} className={cn('px-2.5 py-2 whitespace-nowrap', c.type && c.type !== 'text' && c.type !== 'date' ? 'text-right tabular-nums' : '')}>{formatNgCell(t.totals?.[c.key] ?? null, { ...c, type: c.type ?? 'text' })}</td>)}</tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          ))}
          {report.notes.length > 0 && (
            <div className="text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">Notes</p>
              {report.notes.map((n) => <p key={n}>• {n}</p>)}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button variant="outline" onClick={onExcel} disabled={busy}><FileSpreadsheet className="mr-2 h-4 w-4" />Excel</Button>
          <Button onClick={onPdf} disabled={busy}><FileText className="mr-2 h-4 w-4" />PDF</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function NigeriaPayrollReports() {
  const { organization } = useCurrentOrganization();
  const [periods, setPeriods] = useState<Record<string, PeriodState>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<NgReport | null>(null);
  const [previewDef, setPreviewDef] = useState<NgReportDef | null>(null);

  const defaults: PeriodState = useMemo(() => ({ month: lastMonth, year: String(today.getFullYear()), fromMonth: `${today.getFullYear()}-01`, toMonth: lastMonth }), []);
  const periodState = (id: string) => periods[id] ?? defaults;

  const org = (): NgReportOrg => ({
    name: organization?.legal_name || organization?.name || 'Company',
    tin: organization?.business_number,
    address: [organization?.address_line1, organization?.city, organization?.province].filter(Boolean).join(', '),
  });

  const build = async (def: NgReportDef): Promise<NgReport> => {
    if (!organization?.id) throw new Error('No organisation selected');
    const period = periodFor(def.periodKind, periodState(def.id));
    const data = await loadNgReportData(organization.id, period);
    return buildNgPayrollReport(def.id, { organization: org(), employees: data.employees, stubs: data.stubs, period });
  };

  const run = async (def: NgReportDef, action: 'preview' | 'excel' | 'pdf', existing?: NgReport) => {
    setBusy(`${def.id}:${action}`);
    try {
      const report = existing ?? (await build(def));
      if (action === 'preview') {
        setPreview(report);
        setPreviewDef(def);
      } else if (action === 'excel') {
        downloadNgReportWorkbook(report, org());
        toast.success(`${report.title} downloaded`);
      } else {
        const logoDataUrl = await loadLogoDataUrl(getDocumentLogoUrl(organization, 'payroll'));
        downloadNgReportPdf(report, { ...org(), logoDataUrl });
        toast.success(`${report.title} downloaded`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not build the report');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="border-b bg-muted/50 px-4 py-3">
        <h3 className="font-semibold text-foreground">Nigeria Payroll Reports</h3>
        <p className="text-sm text-muted-foreground">Statutory, financial and management reporting from processed pay runs.</p>
      </div>
      <Tabs defaultValue="sirs" className="p-4">
        <TabsList className="grid h-auto w-full grid-cols-2 lg:grid-cols-4">
          {NG_REPORT_GROUPS.map((g) => {
            const Icon = GROUP_ICONS[g.id];
            return (
              <TabsTrigger key={g.id} value={g.id} className="flex items-center gap-1.5 whitespace-normal py-2 text-xs">
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {g.id === 'sirs' ? 'State IRS (SIRS)' : g.id === 'pencom' ? 'PenCom' : g.id === 'accountant' ? "External Accountant" : 'Management'}
              </TabsTrigger>
            );
          })}
        </TabsList>
        {NG_REPORT_GROUPS.map((g) => (
          <TabsContent key={g.id} value={g.id} className="mt-4 space-y-3">
            <div>
              <p className="font-medium">{g.label}</p>
              <p className="text-sm text-muted-foreground">{g.description}</p>
            </div>
            <div className="divide-y rounded-md border">
              {NG_PAYROLL_REPORTS.filter((r) => r.group === g.id).map((def) => (
                <div key={def.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{def.title}</p>
                      {def.dueNote && <Badge variant="outline" className="text-[11px] font-normal">{def.dueNote}</Badge>}
                    </div>
                    <p className="text-sm text-muted-foreground">{def.description}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                    <PeriodPicker kind={def.periodKind} value={periodState(def.id)} onChange={(v) => setPeriods((p) => ({ ...p, [def.id]: v }))} />
                    <Button size="sm" variant="outline" onClick={() => run(def, 'preview')} disabled={!!busy} aria-label={`Preview ${def.title}`}>
                      {busy === `${def.id}:preview` ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Eye className="mr-1.5 h-4 w-4" />}
                      Preview
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => run(def, 'excel')} disabled={!!busy} aria-label={`Download ${def.title} as Excel`}>
                      {busy === `${def.id}:excel` ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-1.5 h-4 w-4" />}
                      Excel
                    </Button>
                    <Button size="sm" onClick={() => run(def, 'pdf')} disabled={!!busy} aria-label={`Download ${def.title} as PDF`}>
                      {busy === `${def.id}:pdf` ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileText className="mr-1.5 h-4 w-4" />}
                      PDF
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>
        ))}
      </Tabs>
      <p className="flex items-center gap-1.5 border-t px-4 py-2.5 text-xs text-muted-foreground">
        <Calculator className="h-3.5 w-3.5" />
        Built from approved and paid pay runs. Fix the data issues each report lists before filing.
      </p>
      <ReportPreview
        report={preview}
        open={!!preview}
        onOpenChange={(o) => { if (!o) { setPreview(null); setPreviewDef(null); } }}
        busy={!!busy}
        onExcel={() => previewDef && preview && run(previewDef, 'excel', preview)}
        onPdf={() => previewDef && preview && run(previewDef, 'pdf', preview)}
      />
    </Card>
  );
}
