/**
 * Nigerian salary structure for one employee.
 *
 * Earnings are a percentage of BASIC pay (basic = 100%). By default the
 * employee follows the company structure (organizations.payroll_policy, e.g.
 * Earthweb: housing 50%, transport 30%, utility/other 20%); it can be
 * overridden here. Basic, housing and transport are always pensionable
 * (PRA 2014 s.4); other lines only when ticked.
 *
 * Recurring deductions (staff loan, cooperative, union dues, …) are taken
 * from net pay every period after PAYE and pension. The preview uses the same
 * calculator as the pay run.
 */
import { useMemo } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getPayPeriodsPerYear, type PayFrequency } from '@/lib/payrollCalculator';
import { calculateNigeriaPayStub, type NigeriaPayProfile } from '@/lib/payroll/nigeriaPayStub';
import {
  companyPayStructure,
  deductionTypeLabel,
  OTHER_DEDUCTION_TYPES,
  STANDARD_NG_STRUCTURE,
  STATUTORY_PENSIONABLE_KEYS,
  SYSTEM_EARNING_KEYS,
  type EmployeePayStructure,
  type OtherDeductionType,
  type PayStructureEarning,
  type RecurringDeduction,
} from '@/lib/payroll/payStructure';

interface Props {
  value: EmployeePayStructure;
  onChange: (next: EmployeePayStructure) => void;
  /** organizations.payroll_policy */
  payrollPolicy?: unknown;
  companyName?: string;
  annualSalary: number;
  payFrequency: string;
  profile: NigeriaPayProfile;
  pensionExempt?: boolean;
  nhfExempt?: boolean;
}

const ngn = (n: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 2 }).format(n);
const newKey = () => `line_${Math.random().toString(36).slice(2, 8)}`;
const isStatutory = (k: string) => (STATUTORY_PENSIONABLE_KEYS as readonly string[]).includes(k);
const isSystem = (k: string) => (SYSTEM_EARNING_KEYS as readonly string[]).includes(k);

export function NigeriaPayStructureEditor({ value, onChange, payrollPolicy, companyName, annualSalary, payFrequency, profile, pensionExempt, nhfExempt }: Props) {
  const company = companyPayStructure(payrollPolicy);
  const base = company ?? STANDARD_NG_STRUCTURE;
  const override = !!value.overrideEarnings;
  const earnings: PayStructureEarning[] = override ? (value.earnings ?? base.earnings) : base.earnings;
  const deductions = useMemo(() => value.deductions ?? [], [value.deductions]);

  const setEarnings = (list: PayStructureEarning[]) => onChange({ ...value, overrideEarnings: true, earnings: list });
  const setDeductions = (list: RecurringDeduction[]) => onChange({ ...value, deductions: list });
  const updateLine = (i: number, patch: Partial<PayStructureEarning>) => setEarnings(earnings.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const preview = useMemo(() => {
    if (!annualSalary) return null;
    return calculateNigeriaPayStub(
      {
        employeeId: 'preview', province: '', payFrequency: (payFrequency || 'monthly') as PayFrequency, annualSalary,
        regularHours: 0, overtimeHours: 0, vacationHours: 0, sickHours: 0, bonus: 0, commission: 0, otherEarnings: 0,
        td1FederalClaim: 0, td1ProvincialClaim: 0, additionalTaxDeduction: 0,
        ytdGross: 0, ytdCpp: 0, ytdEi: 0, ytdFederalTax: 0, ytdProvincialTax: 0,
        cppExempt: !!pensionExempt, eiExempt: !!nhfExempt,
        payStructure: { earnings },
        recurringDeductions: deductions.filter((d) => d.active !== false),
      },
      profile,
    );
  }, [annualSalary, payFrequency, earnings, deductions, profile, pensionExempt, nhfExempt]);
  const periods = getPayPeriodsPerYear((payFrequency || 'monthly') as PayFrequency);
  const multiple = earnings.reduce((s, l) => s + l.pctOfBasic, 0) / 100;

  return (
    <Card className="p-4 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h4 className="font-medium">Salary structure</h4>
          <p className="text-xs text-muted-foreground">
            Each earning is a percentage of <strong>basic pay</strong>. Regular pay = {+multiple.toFixed(2)} × basic.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Label htmlFor="ng-override" className="text-xs text-muted-foreground whitespace-nowrap">
            {override ? 'Custom for this employee' : `Using ${company ? `${companyName || 'company'} structure` : 'standard structure'}`}
          </Label>
          <Switch
            id="ng-override"
            checked={override}
            onCheckedChange={(c) => onChange({ ...value, overrideEarnings: c, earnings: c ? (value.earnings ?? base.earnings).map((l) => ({ ...l })) : value.earnings })}
            aria-label="Customise structure for this employee"
          />
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Earning</TableHead>
            <TableHead className="w-28 text-right">% of basic</TableHead>
            <TableHead className="w-28 text-center">Pensionable</TableHead>
            <TableHead className="w-36 text-right">Per period</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {earnings.map((l, i) => {
            const amount = preview?.earningsBreakdown?.find((b) => b.key === l.key)?.amount;
            return (
              <TableRow key={l.key}>
                <TableCell>
                  {override && !isSystem(l.key) ? (
                    <Input className="h-8" value={l.label} onChange={(e) => updateLine(i, { label: e.target.value })} aria-label="Earning description" />
                  ) : (
                    <span className="flex items-center gap-1.5 text-sm">{l.key === 'basic' && <Lock className="h-3 w-3 text-muted-foreground" />}{l.label}</span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {override && l.key !== 'basic' ? (
                    <Input type="number" min="0" step="0.5" className="h-8 text-right" value={l.pctOfBasic}
                      onChange={(e) => updateLine(i, { pctOfBasic: Math.max(0, parseFloat(e.target.value) || 0) })} aria-label={`${l.label} percent of basic`} />
                  ) : (
                    <span className="font-mono text-sm">{l.pctOfBasic}%</span>
                  )}
                </TableCell>
                <TableCell className="text-center">
                  <Checkbox
                    checked={l.pensionable}
                    disabled={!override || isStatutory(l.key)}
                    onCheckedChange={(c) => updateLine(i, { pensionable: c === true })}
                    aria-label={`${l.label} pensionable`}
                  />
                </TableCell>
                <TableCell className="text-right font-mono text-sm">{amount !== undefined ? ngn(amount) : '—'}</TableCell>
                <TableCell>
                  {override && !isSystem(l.key) && (
                    <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove earning" onClick={() => setEarnings(earnings.filter((_, j) => j !== i))}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {override && (
        <Button type="button" variant="outline" size="sm" className="gap-1"
          onClick={() => setEarnings([...earnings, { key: newKey(), label: 'Other Allowance', pctOfBasic: 0, pensionable: false }])}>
          <Plus className="h-3.5 w-3.5" /> Add allowance
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Basic, housing and transport are always pensionable (Pension Reform Act 2014, s.4). All earnings are taxable under PAYE.
      </p>

      <div className="space-y-2 border-t pt-4">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="font-medium">Recurring deductions</h4>
            <p className="text-xs text-muted-foreground">Taken from net pay every period after PAYE and pension. One-off deductions (salary advance, OT) are entered on the pay run.</p>
          </div>
          <Button type="button" variant="outline" size="sm" className="gap-1"
            onClick={() => setDeductions([...deductions, { key: newKey(), type: 'loan', mode: 'amount', value: 0, active: true }])}>
            <Plus className="h-3.5 w-3.5" /> Add deduction
          </Button>
        </div>
        {deductions.length === 0 && <p className="text-xs italic text-muted-foreground">None.</p>}
        {deductions.map((d, i) => {
          const patch = (p: Partial<RecurringDeduction>) => setDeductions(deductions.map((x, j) => (j === i ? { ...x, ...p } : x)));
          return (
            <div key={d.key} className="flex items-center gap-2">
              <Select value={d.type} onValueChange={(t) => patch({ type: t as OtherDeductionType })}>
                <SelectTrigger className="h-8 w-48 text-xs" aria-label="Deduction type"><SelectValue /></SelectTrigger>
                <SelectContent>{OTHER_DEDUCTION_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
              </Select>
              <Input className="h-8 flex-1" value={d.label ?? ''} placeholder={deductionTypeLabel(d.type)} onChange={(e) => patch({ label: e.target.value })} aria-label="Deduction description" />
              <Input type="number" min="0" className="h-8 w-28 text-right" value={d.value || ''} placeholder="0"
                onChange={(e) => patch({ value: Math.max(0, parseFloat(e.target.value) || 0) })} aria-label="Deduction amount" />
              <Select value={d.mode} onValueChange={(m) => patch({ mode: m as RecurringDeduction['mode'] })}>
                <SelectTrigger className="h-8 w-[52px] px-2 text-xs" aria-label="Amount or percent of basic"><span>{d.mode === 'percent' ? '%' : '₦'}</span></SelectTrigger>
                <SelectContent>
                  <SelectItem value="amount">₦ per period</SelectItem>
                  <SelectItem value="percent">% of basic</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1 text-xs"><Switch checked={d.active !== false} onCheckedChange={(c) => patch({ active: c })} aria-label="Active" />Active</label>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Remove deduction" onClick={() => setDeductions(deductions.filter((_, j) => j !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          );
        })}
      </div>

      {preview && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md bg-muted/40 p-3 text-sm">
          <span className="font-medium col-span-2 mb-1">Estimated pay per period <Badge variant="outline" className="ml-1 text-[10px]">{periods === 12 ? 'monthly' : `${periods} periods/yr`}</Badge></span>
          <span className="text-muted-foreground">Gross (regular) pay</span><span className="text-right font-mono">{ngn(preview.grossPay)}</span>
          <span className="text-muted-foreground">Pension – employee 8%</span><span className="text-right font-mono">−{ngn(preview.cppContribution)}</span>
          {preview.eiPremium > 0 && (<><span className="text-muted-foreground">NHF 2.5% of basic</span><span className="text-right font-mono">−{ngn(preview.eiPremium)}</span></>)}
          <span className="text-muted-foreground">PAYE income tax</span><span className="text-right font-mono">−{ngn(preview.federalTax)}</span>
          {(preview.otherDeductionLines ?? []).map((d, i) => (
            <span key={i} className="contents"><span className="text-muted-foreground">{d.label}</span><span className="text-right font-mono">−{ngn(d.amount)}</span></span>
          ))}
          <span className="font-medium border-t pt-1">Net pay</span><span className="text-right font-mono font-medium border-t pt-1">{ngn(preview.netPay)}</span>
          <span className="text-xs text-muted-foreground col-span-2">Employer pension 10%: {ngn(preview.cppEmployer)} · NSITF 1%: {ngn(preview.eiEmployer)}</span>
        </div>
      )}
    </Card>
  );
}
