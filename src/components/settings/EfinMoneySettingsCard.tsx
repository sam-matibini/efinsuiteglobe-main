import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Wallet, Loader2, RefreshCw, CheckCircle2, AlertTriangle, ShieldCheck, Info, Unlink, Copy, Eye, EyeOff,
} from 'lucide-react';
import { toast } from 'sonner';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { useCurrentOrganization, useMyOrganizationMemberships } from '@/hooks/useOrganization';
import { useAuth } from '@/hooks/useAuth';
import {
  efinMoneyApi, EFINMONEY_CURRENCIES, type EfinMoneyAccount, type EfinMoneyBalance,
} from '@/lib/efinmoney';

const ADMIN_ROLES = ['owner', 'admin'];

function maskAccount(num?: string | null) {
  if (!num) return '—';
  return num.length <= 4 ? num : `•••• ${num.slice(-4)}`;
}

function formatMoney(amount: unknown, currency?: string | null) {
  const n = Number(amount ?? 0);
  try {
    return n.toLocaleString(undefined, { style: 'currency', currency: currency || 'CAD' });
  } catch {
    return `${n.toFixed(2)} ${currency ?? ''}`.trim();
  }
}

function accountBalance(acc: EfinMoneyAccount) {
  if (acc.balance === null || acc.balance === undefined) return null;
  return typeof acc.balance === 'object' ? acc.balance.amount ?? 0 : acc.balance;
}

/**
 * Settings → Payments: the organization's eFinMoney connection.
 *
 * Once connected, every invoice Pay Now link (/pay/:id) offers "Pay with
 * eFinMoney", and the money lands directly in this organization's eFinMoney
 * wallet. The link token is stored encrypted server-side, and payment links
 * can only collect money, never send or withdraw it.
 */
export function EfinMoneySettingsCard() {
  const { organization } = useCurrentOrganization();
  const { data: memberships } = useMyOrganizationMemberships();
  const { isAdmin: isPlatformAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [connecting, setConnecting] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const orgId = organization?.id;
  const orgRole = memberships?.find((m) => m.organization_id === orgId)?.role;
  const isOrgAdmin = !!orgRole && ADMIN_ROLES.includes(orgRole);
  const isAdmin = isOrgAdmin || isPlatformAdmin;

  const statusQuery = useQuery({
    queryKey: ['efinmoney', 'status', orgId],
    queryFn: () => efinMoneyApi.status(orgId!),
    enabled: !!orgId,
    staleTime: 30_000,
    retry: false,
  });
  const conn = statusQuery.data;
  const connected = conn?.status === 'connected';
  const payrollMissing = connected && Array.isArray(conn?.scopes) && !conn.scopes.includes('payroll');
  const payrollReady = connected && !payrollMissing;

  const balancesQuery = useQuery({
    queryKey: ['efinmoney', 'balances', orgId],
    queryFn: () => efinMoneyApi.balances(orgId!),
    enabled: !!orgId && connected,
    staleTime: 60_000,
    retry: false,
  });
  const accountsQuery = useQuery({
    queryKey: ['efinmoney', 'accounts', orgId],
    queryFn: () => efinMoneyApi.accounts(orgId!),
    enabled: !!orgId && connected,
    staleTime: 60_000,
    retry: false,
  });

  const payrollQuery = useQuery({
    queryKey: ['efinmoney', 'payroll-settings', orgId],
    queryFn: () => efinMoneyApi.payrollSettings(orgId!),
    enabled: !!orgId && payrollReady,
    staleTime: 60_000,
    retry: false,
  });

  const prefsQuery = useQuery({
    queryKey: ['efinmoney', 'wallet-gl', orgId],
    queryFn: async () => {
      const { data } = await supabase
        .from('organizations').select('efinconnect_preferences').eq('id', orgId!).single();
      return ((data as { efinconnect_preferences?: Record<string, unknown> | null } | null)
        ?.efinconnect_preferences ?? {}) as Record<string, unknown>;
    },
    enabled: !!orgId && payrollReady,
    staleTime: 60_000,
  });

  const glAccountsQuery = useQuery({
    queryKey: ['efinmoney', 'wallet-gl-accounts', orgId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('accounts').select('id, code, name')
        .eq('organization_id', orgId!).eq('account_type', 'asset').eq('is_active', true)
        .order('code');
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; code: string; name: string }>;
    },
    enabled: !!orgId && payrollReady,
    staleTime: 300_000,
  });

  const saveWalletGl = useMutation({
    mutationFn: async (accountId: string | null) => {
      const next = { ...(prefsQuery.data ?? {}), efinmoney_wallet_gl_account_id: accountId };
      const { error } = await supabase
        .from('organizations').update({ efinconnect_preferences: next } as never).eq('id', orgId!);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['efinmoney', 'wallet-gl', orgId] });
      toast.success('Payroll settlement account saved');
    },
    onError: (e: Error) => toast.error(e.message || 'Could not save the settlement account'),
  });

  // Back from the eFinMoney consent screen (see EfinMoneyCallback).
  useEffect(() => {
    if (searchParams.get('efinmoney') === 'connected') {
      toast.success('eFinMoney connected');
      const next = new URLSearchParams(searchParams);
      next.delete('efinmoney');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const disconnect = useMutation({
    mutationFn: () => efinMoneyApi.disconnect(orgId!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['efinmoney'] });
      toast.success('eFinMoney disconnected');
    },
    onError: (e: Error) => toast.error(e.message || 'Failed to disconnect'),
  });

  const handleConnect = async () => {
    if (!orgId) return;
    setConnecting(true);
    try {
      const res = await efinMoneyApi.start(orgId);
      if (!res?.link_url) throw new Error('No eFinMoney connect link returned');
      // eFinMoney-hosted consent screen; returns to /settings/efinmoney/callback.
      window.location.href = res.link_url;
    } catch (e) {
      toast.error((e as Error)?.message || 'Could not start eFinMoney connection');
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    if (window.confirm('Disconnect eFinMoney? Customers will no longer see "Pay with eFinMoney" on your payment links.')) {
      disconnect.mutate();
    }
  };

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['efinmoney'] });
  };

  const copy = async (value?: string | null) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied');
    } catch {
      toast.info(value);
    }
  };

  const balances: EfinMoneyBalance[] = Array.isArray(balancesQuery.data) ? balancesQuery.data : [];
  const accounts: EfinMoneyAccount[] = Array.isArray(accountsQuery.data) ? accountsQuery.data : [];

  const badge = statusQuery.isLoading
    ? { label: 'Loading…', icon: Loader2, className: 'bg-muted text-muted-foreground', spin: true }
    : connected
      ? payrollMissing
        ? { label: 'Reconnect for payroll', icon: AlertTriangle, className: 'bg-amber-500/10 text-amber-600', spin: false }
        : { label: 'Payments & payroll ready', icon: CheckCircle2, className: 'bg-emerald-500/10 text-emerald-600', spin: false }
      : {
          label: conn?.reconnect_required ? 'Reconnect required' : 'Not connected',
          icon: AlertTriangle,
          className: 'bg-destructive/10 text-destructive',
          spin: false,
        };
  const BadgeIcon = badge.icon;

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-foreground">eFinMoney</h2>
            <p className="text-sm text-muted-foreground">
              Let customers pay invoices and payment links straight into your eFinMoney wallet
            </p>
          </div>
        </div>
        <Badge className={badge.className}>
          <BadgeIcon className={`w-3.5 h-3.5 mr-1 ${badge.spin ? 'animate-spin' : ''}`} />
          {badge.label}
        </Badge>
      </div>

      <div className="rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground mb-1">How it works</p>
        <p>
          Connect your organization's own eFinMoney account. Every Pay Now link then offers
          <b> Pay with eFinMoney</b> (card, Interac or bank transfer, depending on currency). The
          money lands in your eFinMoney wallet for that currency, and the invoice is marked paid
          with the journal entry (Dr Cash / Cr A/R) posted automatically. efinsuite never holds your
          money, and payment links can only collect money, not send or withdraw it.
        </p>
        <p className="mt-2">
          With the <b>payroll</b> scope, payroll batches can also be paid from your wallets to
          employees' bank or mobile-money accounts in Nigeria, Ghana, Kenya, Uganda, Tanzania,
          Zambia, Rwanda, Cameroon, Senegal and South Africa. You approve each batch in eFinMoney.
        </p>
      </div>

      {statusQuery.isError && (
        <p className="text-sm text-destructive">
          Could not load eFinMoney status: {(statusQuery.error as Error)?.message}
        </p>
      )}

      {connected && conn?.account && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {(conn.account.legal_name || conn.account.name) && (
            <div>
              <span className="text-muted-foreground">Account: </span>
              <span className="text-foreground">{conn.account.legal_name || conn.account.name}</span>
              {conn.account.type && <span className="text-muted-foreground"> ({conn.account.type})</span>}
            </div>
          )}
          {conn.account.country && (
            <div>
              <span className="text-muted-foreground">Country: </span>
              <span className="text-foreground">{conn.account.country}</span>
            </div>
          )}
          {conn.connected_at && (
            <div>
              <span className="text-muted-foreground">Connected: </span>
              <span className="text-foreground">{new Date(conn.connected_at).toLocaleDateString()}</span>
            </div>
          )}
        </div>
      )}

      {connected && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />
          <p>
            When connecting, allow <b>payment links</b> and <b>payroll</b> on the eFinMoney screen.
            You also need an active wallet in each invoice currency ({EFINMONEY_CURRENCIES.join(', ')})
            and in each payroll currency you pay.
          </p>
          {payrollMissing && (
            <p className="mt-2 font-medium">
              This connection was made before payroll was available. Reconnect once to enable payroll.
            </p>
          )}
        </div>
      )}

      {!connected && !statusQuery.isLoading && (
        <p className="text-sm text-muted-foreground">
          eFinMoney won't appear on your payment links until an owner or admin connects it.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && (
          <Button onClick={handleConnect} disabled={connecting || !orgId}>
            {connecting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Wallet className="w-4 h-4 mr-2" />}
            {connected ? 'Reconnect eFinMoney' : 'Connect eFinMoney'}
          </Button>
        )}
        <Button variant="outline" onClick={refreshAll} disabled={statusQuery.isFetching || !orgId}>
          <RefreshCw className={`w-4 h-4 mr-2 ${statusQuery.isFetching ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
        {isAdmin && connected && (
          <Button variant="outline" onClick={handleDisconnect} disabled={disconnect.isPending}>
            <Unlink className="w-4 h-4 mr-2" />
            Disconnect
          </Button>
        )}
      </div>
      {!isAdmin && (
        <p className="text-xs text-muted-foreground">Only organization owners and admins can connect or disconnect eFinMoney.</p>
      )}

      {connected && (
        <div className="space-y-4 pt-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground mb-2">Wallet balances</h3>
            {balancesQuery.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Loading balances…</div>
            ) : balancesQuery.isError ? (
              <p className="text-sm text-destructive">{(balancesQuery.error as Error)?.message}</p>
            ) : balances.length === 0 ? (
              <p className="text-sm text-muted-foreground">No wallet balances found.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {balances.map((b, i) => (
                  <div key={`${b.currency}-${i}`} className="rounded-lg border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-muted-foreground">{b.currency_name || b.currency}</p>
                        <p className="text-lg font-semibold text-foreground">{formatMoney(b.balance, b.currency)}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        {b.is_default && <Badge>Default</Badge>}
                        {b.status && <Badge variant="secondary">{b.status}</Badge>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground mb-2">Virtual accounts</h3>
            {accountsQuery.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Loading accounts…</div>
            ) : accountsQuery.isError ? (
              <p className="text-sm text-destructive">{(accountsQuery.error as Error)?.message}</p>
            ) : accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No virtual accounts found.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {accounts.map((acc) => {
                  const bal = accountBalance(acc);
                  const details = Object.entries(acc.bank_details ?? {}).filter(([, v]) => !!v);
                  return (
                    <div key={acc.id} className="rounded-lg border p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-foreground truncate">{acc.bank_name || acc.account_name}</p>
                          <p className="text-xs text-muted-foreground truncate">{acc.account_name}</p>
                        </div>
                        {acc.status && <Badge variant={acc.status === 'active' ? 'default' : 'secondary'}>{acc.status}</Badge>}
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-xs text-muted-foreground">Account number · {acc.currency}</p>
                          <p className="font-mono text-sm">{revealed[acc.id] ? acc.account_number : maskAccount(acc.account_number)}</p>
                        </div>
                        <div className="flex">
                          <Button size="icon" variant="ghost" aria-label={revealed[acc.id] ? 'Hide account number' : 'Show account number'}
                            onClick={() => setRevealed((r) => ({ ...r, [acc.id]: !r[acc.id] }))}>
                            {revealed[acc.id] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </Button>
                          <Button size="icon" variant="ghost" aria-label="Copy account number" onClick={() => copy(acc.account_number)}>
                            <Copy className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      {details.length > 0 && (
                        <div className="text-xs text-muted-foreground space-y-0.5">
                          {details.map(([k, v]) => (
                            <p key={k}><span className="capitalize">{k.replace(/_/g, ' ')}</span>: {v}</p>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between border-t pt-2 text-sm">
                        <span className="text-muted-foreground">Balance</span>
                        <span className="font-semibold text-foreground">
                          {bal === null ? 'Wallet not linked' : formatMoney(bal, acc.currency)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {connected && payrollReady && (
        <div className="space-y-3 border-t pt-4">
          <h3 className="text-sm font-semibold text-foreground">Payroll</h3>
          {payrollQuery.isError ? (
            <p className="text-sm text-destructive">
              Could not load payroll settings: {(payrollQuery.error as Error)?.message}
            </p>
          ) : (
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <div>
                <span className="text-muted-foreground">Auto-approve: </span>
                <span className="text-foreground">
                  {payrollQuery.isLoading ? '…' : typeof payrollQuery.data?.auto_approve === 'boolean'
                    ? (payrollQuery.data.auto_approve ? 'on' : 'off')
                    : typeof payrollQuery.data?.auto_approve === 'object' && payrollQuery.data.auto_approve.enabled
                      ? 'on' : 'off'}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">Payroll wallets: </span>
                <span className="text-foreground">
                  {payrollQuery.isLoading ? '…'
                    : payrollQuery.data?.wallets?.map((w) => w.currency).filter(Boolean).join(', ') || 'none'}
                </span>
              </div>
            </div>
          )}
          <div className="max-w-md space-y-1">
            <Label>Payroll settlement account</Label>
            <Select
              value={typeof prefsQuery.data?.efinmoney_wallet_gl_account_id === 'string'
                ? prefsQuery.data.efinmoney_wallet_gl_account_id as string : 'none'}
              onValueChange={(v) => saveWalletGl.mutate(v === 'none' ? null : v)}
              disabled={saveWalletGl.isPending}
            >
              <SelectTrigger><SelectValue placeholder="Choose an asset account" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not configured</SelectItem>
                {(glAccountsQuery.data ?? []).map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.code} · {a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              When a payroll line is paid, efinsuite posts Dr Wages Payable / Cr this account.
            </p>
          </div>
        </div>
      )}

      <div className="flex items-start gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
        <p>
          efinsuite never sees your eFinMoney login. You approve the connection on eFinMoney's own
          site, and the connection token is stored encrypted on the server and never sent to the browser.
        </p>
      </div>
    </Card>
  );
}
