import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Play, RefreshCw, Unlink, Wallet } from 'lucide-react';
import {
  usePayrollPaymentBatches, usePayrollPaymentItems, PayrollBatchProvider, providerDefaultRail,
  type PayrollPaymentItem,
} from '@/hooks/usePayrollPaymentBatches';
import { usePayoutProviderToggles } from '@/hooks/usePayoutProviderToggles';
import {
  EFINMONEY_PAYROLL_COUNTRIES, efinCountryRule, efinMoneyApi, type EfinMoneyPayrollSettings,
} from '@/lib/efinmoney';
import { supabase } from '@/integrations/supabase/client';

import { usePayRuns } from '@/hooks/usePayRuns';
import { FundingBankSelect } from '@/components/treasury/FundingBankSelect';
import { RailPicker, PROVIDER_RAILS } from '@/components/treasury/RailPicker';
import { useFundingBankAccounts, Rail } from '@/hooks/useFundingBankAccounts';
import { useIsReadOnly } from '@/hooks/useIsReadOnly';
import { useCurrentOrganization } from '@/hooks/useOrganization';

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  draft: 'outline', approved: 'secondary', processing: 'secondary',
  completed: 'default', partial: 'destructive', failed: 'destructive', cancelled: 'outline',
};

const EFIN_STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  awaiting_approval: 'secondary',
  approved: 'secondary',
  processing: 'secondary',
  completed: 'default',
  partially_completed: 'destructive',
  failed: 'destructive',
  rejected: 'destructive',
  cancelled: 'outline',
};

const ACTIVE_EFIN_STATUSES = ['awaiting_approval', 'approved', 'processing', 'pending', 'retried'];

export default function PayrollPayments() {
  const { batchId } = useParams<{ batchId: string }>();
  return batchId ? <PayrollBatchDetail batchId={batchId} /> : <PayrollBatchList />;
}

function PayrollBatchList() {
  const { batches, isLoading, create, process, syncEfinMoney } = usePayrollPaymentBatches();
  const { payRuns } = usePayRuns();
  const { accounts: fundingAccounts } = useFundingBankAccounts();
  const isReadOnly = useIsReadOnly();
  const { isEnabled } = usePayoutProviderToggles();

  const [open, setOpen] = useState(false);
  const [payRunId, setPayRunId] = useState<string>('');
  const [bankId, setBankId] = useState<string>('');
  const [provider, setProvider] = useState<PayrollBatchProvider>('stripe');
  const [rail, setRail] = useState<Rail>('ach');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));

  const eligibleRuns = (payRuns ?? []).filter((r) => ['approved', 'processed'].includes(r.status as string));
  const selectedBank = fundingAccounts.find((a) => a.id === bankId);
  const isEfin = provider === 'efinmoney';
  const availableRails = [
    ...(selectedBank?.railsSupported ?? (['manual', 'cheque'] as Rail[])),
    ...PROVIDER_RAILS,
  ];

  const changeProvider = (v: PayrollBatchProvider) => {
    setProvider(v);
    setRail(providerDefaultRail(v) as Rail);
  };

  const submit = async () => {
    if (!payRunId) return;
    await create.mutateAsync({
      pay_run_id: payRunId,
      pay_date: payDate,
      funding_bank_account_id: isEfin ? null : bankId || null,
      provider,
      default_rail: isEfin ? 'wallet_efinmoney' : rail,
    });
    setOpen(false);
    setPayRunId('');
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Payroll Payments</h1>
          <p className="text-muted-foreground">Draw employee net pay from your funding bank via ACH, EFT, wire, wallet or cheque</p>
        </div>
        {!isReadOnly && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button><Play className="mr-2 h-4 w-4" />New Payroll Batch</Button></DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader><DialogTitle>Create Payroll Payment Batch</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <Label>Pay run</Label>
                  <Select value={payRunId} onValueChange={setPayRunId}>
                    <SelectTrigger><SelectValue placeholder="Choose an approved pay run" /></SelectTrigger>
                    <SelectContent>
                      {eligibleRuns.length === 0 && (
                        <div className="px-3 py-2 text-xs text-muted-foreground">No approved pay runs ready to pay.</div>
                      )}
                      {eligibleRuns.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.pay_period_start} → {r.pay_period_end} · ${Number(r.total_net ?? 0).toFixed(2)} ({r.employee_count ?? 0} emp.)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label>Pay date</Label>
                    <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
                  </div>
                  <div>
                    <Label>Provider</Label>
                    <Select value={provider} onValueChange={(v) => changeProvider(v as PayrollBatchProvider)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Banks & processors</SelectLabel>
                          {isEnabled('stripe') && <SelectItem value="stripe">Stripe</SelectItem>}
                          {isEnabled('plaid') && <SelectItem value="plaid">Plaid</SelectItem>}
                          {isEnabled('paysafe') && <SelectItem value="paysafe_eft">Paysafe EFT</SelectItem>}
                          {isEnabled('paysafe') && <SelectItem value="paysafe_card">Paysafe Card (Credit / Debit Visa)</SelectItem>}
                          {isEnabled('wire') && <SelectItem value="wire">Wire</SelectItem>}
                        </SelectGroup>
                        {isEnabled('wise') && (
                          <SelectGroup>
                            <SelectLabel>Wise</SelectLabel>
                            <SelectItem value="wise_eft">Wise EFT</SelectItem>
                            <SelectItem value="wise_etransfer">Wise e-Transfer</SelectItem>
                            <SelectItem value="wise_card">Wise Card payout</SelectItem>
                          </SelectGroup>
                        )}
                        <SelectGroup>
                          <SelectLabel>Wallets</SelectLabel>
                          {isEnabled('stripe') && <SelectItem value="wallet">Stripe / Paddle Wallet</SelectItem>}
                          {isEnabled('efinmoney') && <SelectItem value="efinmoney">eFinMoney Wallet</SelectItem>}
                        </SelectGroup>
                        <SelectGroup>
                          <SelectLabel>Other</SelectLabel>
                          {isEnabled('cheque') && <SelectItem value="cheque">Cheque</SelectItem>}
                          {isEnabled('manual') && <SelectItem value="manual">Manual</SelectItem>}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {isEfin ? (
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-muted-foreground">
                    <p className="font-medium text-foreground">Paid from your eFinMoney wallets</p>
                    <p>
                      Each employee is paid in their country's currency by bank or mobile money. You approve the
                      batch in eFinMoney with your PIN. No funding bank is needed. Check recipient details on the
                      batch screen before sending.
                    </p>
                  </div>
                ) : (
                  <>
                    <div>
                      <Label>Funding bank account</Label>
                      <FundingBankSelect value={bankId} onValueChange={setBankId} requireRail="any" />
                    </div>
                    <div>
                      <Label>Default rail (per employee, can be edited later)</Label>
                      <RailPicker value={rail} onChange={setRail} available={availableRails} />
                    </div>
                  </>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
                <Button onClick={submit} disabled={!payRunId || create.isPending}>Create batch</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>

      <Card>
        <CardHeader><CardTitle>Batches</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <p>Loading…</p> : batches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payroll payment batches yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Batch</TableHead>
                  <TableHead>Pay date</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Approval</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <Link className="font-mono text-xs hover:underline" to={`/treasury/payroll-payments/${b.id}`}>
                        {b.batch_number}
                      </Link>
                    </TableCell>
                    <TableCell>{b.pay_date}</TableCell>
                    <TableCell><Badge variant="outline">{b.provider}</Badge></TableCell>
                    <TableCell><Badge variant="secondary">{b.approval_state.replace('_', ' ')}</Badge></TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={STATUS_VARIANT[b.status] ?? 'outline'}>{b.status}</Badge>
                        {b.efinmoney_status && (
                          <Badge variant={EFIN_STATUS_VARIANT[b.efinmoney_status] ?? 'outline'}>
                            eFinMoney: {b.efinmoney_status.replace(/_/g, ' ')}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono">{b.currency} {Number(b.total_net).toFixed(2)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {b.efinmoney_batch_id && ACTIVE_EFIN_STATUSES.includes(b.efinmoney_status ?? '') && (
                          <Button size="sm" variant="ghost" onClick={() => syncEfinMoney.mutate(b.id)} title="Refresh from eFinMoney">
                            <RefreshCw className="h-3 w-3" />
                          </Button>
                        )}
                        {!isReadOnly && b.approval_state === 'approved' && ['draft', 'approved'].includes(b.status) && (
                          <Button size="sm" variant="outline" onClick={() => process.mutate(b.id)}>
                            <Play className="mr-2 h-3 w-3" />
                            {b.provider === 'efinmoney' ? 'Send to eFinMoney' : 'Process'}
                          </Button>
                        )}
                      </div>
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

/** Per-line recipient coordinates. Bank account numbers stay masked here. */
function EfinRecipientRow({ item, disabled }: { item: PayrollPaymentItem; disabled: boolean }) {
  const queryClient = useQueryClient();
  const [country, setCountry] = useState(item.country ?? '');
  const [method, setMethod] = useState<'bank' | 'mobile_money'>(item.payout_method ?? 'bank');
  const [bankCode, setBankCode] = useState(item.bank_code ?? '');
  const [network, setNetwork] = useState(item.mobile_network ?? '');
  const [phone, setPhone] = useState(item.payout_phone ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCountry(item.country ?? '');
    setMethod(item.payout_method ?? 'bank');
    setBankCode(item.bank_code ?? '');
    setNetwork(item.mobile_network ?? '');
    setPhone(item.payout_phone ?? '');
  }, [item.country, item.payout_method, item.bank_code, item.mobile_network, item.payout_phone]);

  const rule = efinCountryRule(country);
  const networks: string[] = rule?.networks ? [...rule.networks] : [];

  const save = async (patch: Record<string, unknown>) => {
    if (disabled) return;
    setSaving(true);
    const { error } = await supabase.from('payroll_payment_items').update(patch as never).eq('id', item.id);
    setSaving(false);
    if (error) toast.error(error.message);
    else queryClient.invalidateQueries({ queryKey: ['payroll-payment-items', item.batch_id] });
  };

  return (
    <TableRow>
      <TableCell className="text-xs">
        <div className="font-medium">{item.employee_ref || item.id.slice(0, 8)}</div>
        <div className="text-muted-foreground">{Number(item.amount).toLocaleString()} {item.currency}</div>
      </TableCell>
      <TableCell>
        <Select value={country} onValueChange={(v) => {
          setCountry(v);
          const nextMethod = efinCountryRule(v)?.bank ? 'bank' : 'mobile_money';
          setMethod(nextMethod);
          void save({ country: v, payout_method: nextMethod, mobile_network: null, payout_phone: null });
        }} disabled={disabled || saving}>
          <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Country" /></SelectTrigger>
          <SelectContent>
            {EFINMONEY_PAYROLL_COUNTRIES.map((c) => (
              <SelectItem key={c.code} value={c.code}>{c.code} · {c.currency}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        <Select value={method} onValueChange={(v) => {
          const next = v as 'bank' | 'mobile_money';
          setMethod(next);
          void save({ payout_method: next });
        }} disabled={disabled || saving || !rule}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            {rule?.bank && <SelectItem value="bank">Bank</SelectItem>}
            {networks.length > 0 && <SelectItem value="mobile_money">Mobile money</SelectItem>}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        {method === 'bank' ? (
          <div className="space-y-1">
            <Input
              className="h-8 text-xs" placeholder={country === 'NG' ? 'Bank code *' : 'Bank code'}
              value={bankCode} onChange={(e) => setBankCode(e.target.value)}
              onBlur={() => bankCode !== (item.bank_code ?? '') && void save({ bank_code: bankCode || null })}
              disabled={disabled || saving}
            />
            <p className="text-[10px] text-muted-foreground">{item.destination_account_masked ?? 'No account on file'}</p>
          </div>
        ) : (
          <div className="space-y-1">
            <Select value={network} onValueChange={(v) => { setNetwork(v); void save({ mobile_network: v }); }}
              disabled={disabled || saving}>
              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Network" /></SelectTrigger>
              <SelectContent>
                {networks.map((n) => <SelectItem key={n} value={n}>{n.replace(/_/g, ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input
              className="h-8 text-xs" placeholder="+233…"
              value={phone} onChange={(e) => setPhone(e.target.value)}
              onBlur={() => phone !== (item.payout_phone ?? '') && void save({ payout_phone: phone || null })}
              disabled={disabled || saving}
            />
          </div>
        )}
      </TableCell>
      <TableCell>
        <Badge variant={STATUS_VARIANT[item.status] ?? 'outline'}>{item.status}</Badge>
        {item.efinmoney_status && <p className="mt-1 text-[10px] text-muted-foreground">{item.efinmoney_status}</p>}
        {item.failure_reason && <p className="mt-1 text-[10px] text-destructive">{item.failure_reason}</p>}
      </TableCell>
    </TableRow>
  );
}

function PayrollBatchDetail({ batchId }: { batchId: string }) {
  const { batches, isLoading, process, syncEfinMoney, cancelEfinMoney } = usePayrollPaymentBatches();
  const { data: items = [], isLoading: itemsLoading } = usePayrollPaymentItems(batchId);
  const { organization } = useCurrentOrganization();
  const isReadOnly = useIsReadOnly();
  const [settings, setSettings] = useState<EfinMoneyPayrollSettings | null>(null);

  const batch = batches.find((b) => b.id === batchId);
  const isEfin = batch?.provider === 'efinmoney';
  const submitted = !!batch?.efinmoney_batch_id;
  const locked = submitted || !['draft', 'approved'].includes(batch?.status ?? 'draft') || isReadOnly;

  useEffect(() => {
    if (!organization?.id || !isEfin) return;
    efinMoneyApi.payrollSettings(organization.id).then(setSettings).catch(() => undefined);
  }, [organization?.id, isEfin]);

  if (isLoading) return <div className="p-6"><p>Loading…</p></div>;
  if (!batch) return <div className="p-6"><p className="text-sm text-muted-foreground">Batch not found.</p></div>;

  const paid = items.filter((i) => i.status === 'completed').length;
  const failed = items.filter((i) => i.status === 'failed').length;
  const pending = items.length - paid - failed;
  const autoApprove = settings?.auto_approve;
  const autoApproveLabel = typeof autoApprove === 'boolean'
    ? (autoApprove ? 'on' : 'off')
    : autoApprove?.enabled ? 'on' : 'off';

  const banner = !isEfin ? null
    : batch.efinmoney_status === 'awaiting_approval'
      ? { tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-300', title: 'Waiting for approval in eFinMoney', body: 'The employer approves this batch in Business → Payroll with their PIN. Nothing is paid before approval.' }
      : batch.efinmoney_status === 'rejected'
        ? { tone: 'bg-destructive/10 text-destructive', title: 'Rejected in eFinMoney', body: batch.efinmoney_error ?? 'The employer rejected this payroll.' }
        : ['completed', 'partially_completed', 'failed'].includes(batch.efinmoney_status ?? '')
          ? { tone: 'bg-muted text-muted-foreground', title: 'Payroll finished in eFinMoney', body: `Partner status: ${batch.efinmoney_status}` }
          : submitted
            ? { tone: 'bg-primary/10 text-primary', title: 'eFinMoney is processing this batch', body: `Partner status: ${batch.efinmoney_status ?? 'approved'}` }
            : null;

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" asChild><Link to="/treasury/payroll-payments"><ArrowLeft className="h-4 w-4" /></Link></Button>
        <div>
          <h1 className="text-2xl font-bold">{batch.batch_number}</h1>
          <p className="text-sm text-muted-foreground">
            Pay date {batch.pay_date} · {batch.currency} {Number(batch.total_net).toLocaleString()} · {items.length} employees
          </p>
        </div>
      </div>

      {banner && (
        <div className={`rounded-lg border p-4 text-sm ${banner.tone}`}>
          <p className="font-semibold">{banner.title}</p>
          <p className="mt-1">{banner.body}</p>
        </div>
      )}

      {isEfin && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle>eFinMoney payroll</CardTitle>
            <div className="flex flex-wrap gap-2">
              {submitted && (
                <Button size="sm" variant="outline" onClick={() => syncEfinMoney.mutate(batch.id)}>
                  <RefreshCw className="mr-2 h-3 w-3" /> Sync status
                </Button>
              )}
              {submitted && batch.efinmoney_status === 'awaiting_approval' && !isReadOnly && (
                <Button size="sm" variant="outline" onClick={() => cancelEfinMoney.mutate(batch.id)}>
                  <Unlink className="mr-2 h-3 w-3" /> Cancel in eFinMoney
                </Button>
              )}
              {!submitted && batch.approval_state === 'approved' && ['draft', 'approved'].includes(batch.status) && !isReadOnly && (
                <Button size="sm" onClick={() => process.mutate(batch.id)} disabled={process.isPending}>
                  <Wallet className="mr-2 h-3 w-3" /> Send to eFinMoney
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <div><span className="text-muted-foreground">Partner batch: </span><span className="font-mono">{batch.efinmoney_batch_id ?? 'not sent'}</span></div>
              <div><span className="text-muted-foreground">Reference: </span><span className="font-mono">{batch.id}</span></div>
              <div><span className="text-muted-foreground">Approval mode: </span><span>{batch.efinmoney_approval_mode ?? (autoApprove === undefined ? '—' : `auto-approve ${autoApproveLabel}`)}</span></div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Badge variant={STATUS_VARIANT[batch.status] ?? 'outline'}>local: {batch.status}</Badge>
              {batch.efinmoney_status && (
                <Badge variant={EFIN_STATUS_VARIANT[batch.efinmoney_status] ?? 'outline'}>
                  eFinMoney: {batch.efinmoney_status.replace(/_/g, ' ')}
                </Badge>
              )}
              <Badge variant="secondary">{paid} paid · {failed} failed · {pending} remaining</Badge>
            </div>
            {batch.efinmoney_error && <p className="text-destructive">{batch.efinmoney_error}</p>}
            {batch.efinmoney_totals?.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Currency</TableHead><TableHead>Count</TableHead>
                    <TableHead className="text-right">Net</TableHead><TableHead className="text-right">Fees</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.efinmoney_totals.map((t) => (
                    <TableRow key={t.currency}>
                      <TableCell>{t.currency}</TableCell><TableCell>{t.count}</TableCell>
                      <TableCell className="text-right font-mono">{Number(t.amount).toLocaleString()}</TableCell>
                      <TableCell className="text-right font-mono">{Number(t.fees).toLocaleString()}</TableCell>
                      <TableCell className="text-right font-mono">{Number(t.debit).toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!submitted && (
              <p className="text-xs text-muted-foreground">
                Check each recipient's country, method and bank code or mobile-money network before sending.
                eFinMoney validates every line at once; nothing is stored if a line is wrong.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Payment items</CardTitle></CardHeader>
        <CardContent>
          {itemsLoading ? <p className="text-sm text-muted-foreground">Loading items…</p> : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payment items.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  {isEfin ? (
                    <><TableHead>Country</TableHead><TableHead>Method</TableHead><TableHead>Recipient details</TableHead></>
                  ) : <TableHead>Amount</TableHead>}
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => isEfin ? (
                  <EfinRecipientRow key={item.id} item={item} disabled={locked} />
                ) : (
                  <TableRow key={item.id}>
                    <TableCell className="text-xs">{item.employee_ref ?? item.id.slice(0, 8)}</TableCell>
                    <TableCell className="text-xs">{Number(item.amount).toLocaleString()} {item.currency}</TableCell>
                    <TableCell><Badge variant={STATUS_VARIANT[item.status] ?? 'outline'}>{item.status}</Badge></TableCell>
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
