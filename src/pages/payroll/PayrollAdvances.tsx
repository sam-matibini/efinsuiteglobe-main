import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Ban, HandCoins, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { usePayrollLocalization } from '@/hooks/usePayrollLocalization';
import { usePayrollAdvances, type NewAdvance } from '@/hooks/usePayrollAdvances';
import { useConfirmDelete } from '@/hooks/useConfirmDelete';
import { ADVANCE_TYPE_LABELS, payrollPolicyFrom, type AdvanceState, type AdvanceType } from '@/lib/payroll/payrollAdvances';
import { cn } from '@/lib/utils';

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const STATE_BADGE: Record<AdvanceState, { label: string; className: string }> = {
  outstanding: { label: 'Awaiting pay run', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  part_recovered: { label: 'Part recovered', className: 'bg-blue-100 text-blue-800 border-blue-200' },
  recovered: { label: 'Recovered', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  cancelled: { label: 'Cancelled', className: 'bg-muted text-muted-foreground' },
};

interface DraftRow extends Omit<NewAdvance, 'amount'> { key: number; amount: string }

const blankRow = (key: number, type: AdvanceType = 'overtime', date = todayIso()): DraftRow => ({ key, employee_id: '', advance_type: type, amount: '', paid_date: date, reference: '' });

export default function PayrollAdvances() {
  const { organization } = useCurrentOrganization();
  const { payrollConfig, countryCode } = usePayrollLocalization();
  const { list, ledger, create, cancel, setPolicy } = usePayrollAdvances();
  const [rows, setRows] = useState<DraftRow[]>([blankRow(1)]);
  const [postToLedger, setPostToLedger] = useState(true);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const policy = payrollPolicyFrom(organization);
  const confirm = useConfirmDelete();

  const money = useMemo(() => {
    const f = new Intl.NumberFormat(payrollConfig.currencyLocale, { style: 'currency', currency: payrollConfig.currencyCode });
    return (n: number) => f.format(n);
  }, [payrollConfig.currencyLocale, payrollConfig.currencyCode]);

  const { data: employees = [] } = useQuery({
    queryKey: ['advance-employees', organization?.id],
    enabled: !!organization?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('employees')
        .select('id, first_name, last_name, employee_number, department')
        .eq('organization_id', organization!.id)
        .is('deleted_at', null)
        .in('status', ['active', 'onboarding'])
        .order('last_name');
      if (error) throw error;
      return data ?? [];
    },
  });
  const employeeOptions = employees.map((e) => ({ value: e.id, label: `${e.first_name} ${e.last_name}`, keywords: `${e.employee_number} ${e.department ?? ''}` }));

  const all = list.data?.rows ?? [];
  const shown = filter === 'open' ? all.filter((r) => r.state === 'outstanding' || r.state === 'part_recovered') : all;
  const outstandingTotal = all.filter((r) => r.state !== 'cancelled').reduce((s, r) => s + r.outstanding, 0);
  const awaiting = all.filter((r) => r.state === 'outstanding').length;
  const otOutstanding = all.filter((r) => r.state !== 'cancelled' && r.advance.advance_type === 'overtime').reduce((s, r) => s + r.outstanding, 0);

  const update = (key: number, patch: Partial<DraftRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => setRows((rs) => {
    const last = rs[rs.length - 1];
    return [...rs, blankRow(Math.max(...rs.map((r) => r.key)) + 1, last?.advance_type, last?.paid_date)];
  });

  const save = () => {
    const ready = rows.filter((r) => r.employee_id || r.amount);
    const bad = ready.find((r) => !r.employee_id || !(parseFloat(r.amount) > 0) || !r.paid_date);
    if (!ready.length) return toast.error('Add at least one advance');
    if (bad) return toast.error('Each advance needs an employee, an amount above zero and the date it was paid');
    create.mutate(
      {
        advances: ready.map((r) => ({ employee_id: r.employee_id, advance_type: r.advance_type, amount: parseFloat(r.amount), paid_date: r.paid_date, reference: r.reference?.trim() || undefined })),
        postToLedger: postToLedger && !!ledger.data?.staffAdvances && !!ledger.data?.cash,
      },
      { onSuccess: () => setRows([blankRow(1, ready[ready.length - 1].advance_type, ready[ready.length - 1].paid_date)]) },
    );
  };

  const canPost = !!ledger.data?.staffAdvances && !!ledger.data?.cash;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><HandCoins className="h-6 w-6 text-primary" /> Payroll Advances</h1>
        <p className="text-sm text-muted-foreground">
          Record overtime, salary and other advances paid between pay runs. The next pay run adds earnings advances to gross pay so tax
          {countryCode === 'NG' ? ' and pension are' : ' is'} calculated, then deducts everything already paid from net pay.
        </p>
      </div>

      {list.data?.migrationMissing && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>The payroll advances database update has not been applied yet. Ask your administrator to run the latest Supabase migration.</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 md:grid-cols-3">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Outstanding advances</p><p className="text-xl font-semibold">{money(outstandingTotal)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">of which overtime advances</p><p className="text-xl font-semibold">{money(otOutstanding)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Awaiting the next pay run</p><p className="text-xl font-semibold">{awaiting}</p></CardContent></Card>
      </div>

      {countryCode === 'NG' && (
        <Card>
          <CardContent className="flex items-start justify-between gap-4 p-4">
            <div>
              <p className="font-medium">Overtime advances are pensionable</p>
              <p className="text-sm text-muted-foreground">
                When on, pension (8% employee, 10% employer) is also calculated on overtime advances in the pay run. The Pension Reform Act 2014 sets
                basic + housing + transport as the minimum pensionable pay; a company may include more. Overtime advances are always taxed.
              </p>
            </div>
            <Switch
              checked={policy.overtimeAdvancePensionable}
              disabled={setPolicy.isPending}
              onCheckedChange={(v) => setPolicy.mutate({ overtime_advance_pensionable: v })}
              aria-label="Overtime advances are pensionable"
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Record advances paid</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="hidden md:grid md:grid-cols-[2fr_1.6fr_1fr_1fr_1.2fr_40px] gap-2 text-xs font-medium text-muted-foreground">
            <span>Employee</span><span>Type</span><span>Amount</span><span>Date paid</span><span>Reference</span><span />
          </div>
          {rows.map((r) => (
            <div key={r.key} className="grid gap-2 md:grid-cols-[2fr_1.6fr_1fr_1fr_1.2fr_40px]">
              <SearchableSelect value={r.employee_id} onValueChange={(v) => update(r.key, { employee_id: v })} options={employeeOptions} placeholder="Select employee" searchPlaceholder="Search employees…" emptyText="No employees found" />
              <Select value={r.advance_type} onValueChange={(v) => update(r.key, { advance_type: v as AdvanceType })}>
                <SelectTrigger aria-label="Advance type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(ADVANCE_TYPE_LABELS) as AdvanceType[]).map((t) => <SelectItem key={t} value={t}>{ADVANCE_TYPE_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input inputMode="decimal" placeholder="0.00" value={r.amount} onChange={(e) => update(r.key, { amount: e.target.value.replace(/[^\d.]/g, '') })} aria-label="Amount" />
              <Input type="date" value={r.paid_date} max={todayIso()} onChange={(e) => update(r.key, { paid_date: e.target.value })} aria-label="Date paid" />
              <Input placeholder="e.g. OT week 46" value={r.reference ?? ''} onChange={(e) => update(r.key, { reference: e.target.value })} aria-label="Reference" />
              <Button variant="ghost" size="icon" onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [blankRow(1)]))} aria-label="Remove row">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="outline" size="sm" onClick={addRow}><Plus className="mr-1.5 h-4 w-4" />Add row</Button>
              <label className={cn('flex items-center gap-2 text-sm', !canPost && 'text-muted-foreground')}>
                <Checkbox checked={postToLedger && canPost} disabled={!canPost} onCheckedChange={(v) => setPostToLedger(v === true)} />
                Post to the ledger (Dr Staff advances, Cr {ledger.data?.cash?.name ?? 'Bank'})
              </label>
              {!canPost && !ledger.isLoading && <span className="text-xs text-muted-foreground">Add a “Staff advances” asset account to post advances to the ledger.</span>}
            </div>
            <Button onClick={save} disabled={create.isPending || list.data?.migrationMissing}><Save className="mr-1.5 h-4 w-4" />Save advances</Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Overtime and other earnings advances are paid gross; the pay run taxes them{countryCode === 'NG' && policy.overtimeAdvancePensionable ? ' and deducts pension on overtime advances' : ''}. Salary advances are only deducted from net pay. Recovery never takes net pay below zero — any balance carries to the next run.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="text-base">Advances</CardTitle>
          <div className="flex items-center gap-2">
            <Label className="text-xs text-muted-foreground">Show</Label>
            <Select value={filter} onValueChange={(v) => setFilter(v as 'open' | 'all')}>
              <SelectTrigger className="h-8 w-48"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="open">Not yet recovered</SelectItem><SelectItem value="all">All advances</SelectItem></SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {list.isLoading ? <Skeleton className="h-40 w-full" /> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date paid</TableHead><TableHead>Employee</TableHead><TableHead>Type</TableHead><TableHead>Reference</TableHead>
                  <TableHead className="text-right">Amount</TableHead><TableHead className="text-right">Recovered</TableHead><TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Status</TableHead><TableHead>Pay run</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.length === 0 && (
                  <TableRow><TableCell colSpan={10} className="py-8 text-center text-muted-foreground">{filter === 'open' ? 'No advances waiting for a pay run.' : 'No advances recorded yet.'}</TableCell></TableRow>
                )}
                {shown.map((r) => (
                  <TableRow key={r.advance.id} className={r.state === 'cancelled' ? 'opacity-60' : ''}>
                    <TableCell className="whitespace-nowrap">{new Date(`${r.advance.paid_date}T00:00:00`).toLocaleDateString('en-GB')}</TableCell>
                    <TableCell><p className="font-medium">{r.employeeName}</p><p className="text-xs text-muted-foreground">{r.employeeNumber}</p></TableCell>
                    <TableCell className="text-sm">{ADVANCE_TYPE_LABELS[r.advance.advance_type]}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.advance.reference || '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(Number(r.advance.amount))}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(r.recovered)}</TableCell>
                    <TableCell className="text-right tabular-nums font-medium">{money(r.state === 'cancelled' ? 0 : r.outstanding)}</TableCell>
                    <TableCell><Badge variant="outline" className={STATE_BADGE[r.state].className}>{STATE_BADGE[r.state].label}</Badge></TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.payRunLabels.join(', ') || '—'}</TableCell>
                    <TableCell>
                      {r.state === 'outstanding' && !r.earningsIncluded && (
                        <Button variant="ghost" size="icon" aria-label="Cancel advance" disabled={cancel.isPending}
                          onClick={() => confirm(() => cancel.mutate({ id: r.advance.id, reason: 'Cancelled before payroll' }), { itemName: `${ADVANCE_TYPE_LABELS[r.advance.advance_type]} of ${money(Number(r.advance.amount))} for ${r.employeeName}`, title: 'Cancel this advance?', confirmLabel: 'Cancel advance' })}>
                          <Ban className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
