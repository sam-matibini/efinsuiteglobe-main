import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Copy, Plus, Wallet, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
// import { useVirtualAccounts } from '@/hooks/useVirtualAccounts';
// import { CreateVirtualAccountDialog } from './CreateVirtualAccountDialog';
import {
  efinMoneyApi, EFINMONEY_CURRENCIES, type EfinMoneyAccount, type EfinMoneyBalance,
} from '@/lib/efinmoney';
import { useQuery } from '@tanstack/react-query';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { useEfinMoneyConnect } from '@/hooks/useEfinMoneyConnect';

const statusVariant: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  active: 'default',
  pending: 'secondary',
  failed: 'destructive',
};

function formatMoney(amount: unknown, currency?: string | null) {
  const n = Number(amount ?? 0);
  try {
    return n.toLocaleString(undefined, { style: 'currency', currency: currency || 'CAD' });
  } catch {
    return `${n.toFixed(2)} ${currency ?? ''}`.trim();
  }
}

export function VirtualAccountsList() {
  // const { accounts, isLoading } = useVirtualAccounts();
  const { organization } = useCurrentOrganization();
  const orgId = organization?.id;

  const statusQuery = useQuery({
    queryKey: ['efinmoney', 'status', orgId],
    queryFn: () => efinMoneyApi.status(orgId!),
    enabled: !!orgId,
    staleTime: 30_000,
    retry: false,
  });
  const conn = statusQuery.data;
  const connected = conn?.status === 'connected';
  const { connect, isConnecting } = useEfinMoneyConnect();

  const accountsQuery = useQuery({
      queryKey: ['efinmoney', 'accounts', orgId],
      queryFn: () => efinMoneyApi.accounts(orgId!),
      enabled: !!orgId && connected,
      staleTime: 60_000,
      retry: false,
    });
  const accounts: EfinMoneyAccount[] = Array.isArray(accountsQuery.data) ? accountsQuery.data : [];

  const balancesQuery = useQuery({
    queryKey: ['efinmoney', 'balances', orgId],
    queryFn: () => efinMoneyApi.balances(orgId!),
    enabled: !!orgId && connected,
    staleTime: 60_000,
    retry: false,
  });
  const balances: EfinMoneyBalance[] = Array.isArray(balancesQuery.data) ? balancesQuery.data : [];
  // const [open, setOpen] = useState(false);

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success('Copied to clipboard');
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Wallet className="w-5 h-5" /> Virtual Accounts
          </CardTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Fund virtual accounts to enable money-out operations. Create one per currency.
          </p>
        </div>
        {/* <Button onClick={() => setOpen(true)}>
          <Plus className="w-4 h-4 mr-2" /> Create Virtual Account
        </Button> */}
      </CardHeader>
      <CardContent>
        {!connected ? (
          <div className="text-center py-8 text-muted-foreground">
            <p>eFinMoney is not connected. Connect your account to view virtual accounts.</p>
            <Button onClick={connect} disabled={isConnecting || !orgId} className="mt-3">
              {isConnecting ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <Wallet className="w-4 h-4 mr-2" />
              )}
              Connect eFinMoney
            </Button>
          </div>
        ) : accountsQuery.isLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Loading…
          </div>
        ) : accounts.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground">
            No virtual accounts yet. Create one on efinMoney to start receiving funds.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Currency</TableHead>
                <TableHead>Account number</TableHead>
                <TableHead>Bank</TableHead>
                <TableHead>Account name</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expires</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium">{a.currency}</TableCell>
                  <TableCell>
                    {a.account_number ? (
                      <button
                        type="button"
                        onClick={() => copy(a.account_number!)}
                        className="inline-flex items-center gap-2 hover:text-primary"
                      >
                        <span className="font-mono">{a.account_number}</span>
                        <Copy className="w-3 h-3" />
                      </button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>{a.bank_name ?? '—'}</TableCell>
                  <TableCell>{a.account_name ?? '—'}</TableCell>
                  <TableCell className="text-right font-mono">
                    {new Intl.NumberFormat(undefined, {
                      style: 'currency',
                      currency: a.currency || 'USD',
                    }).format(Number(a.balance ?? 0))}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant[a.status] ?? 'outline'}>{a.status}</Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(a.expires_at).toLocaleDateString()}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {/* eFinMoney wallet balances (shown when available) */}
        {connected && (balancesQuery.isLoading || balances.length > 0) && (
          <div className="mt-6">
            <h3 className="text-sm font-semibold text-foreground mb-2">Wallets</h3>
            {balancesQuery.isLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading wallets…
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {balances.map((b, i) => (
                  <div key={`${b.currency}-${i}`} className="rounded-lg border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-muted-foreground">{b.currency_name || b.currency}</p>
                        <p className="text-lg font-semibold text-foreground">
                          {formatMoney(b.balance, b.currency)}
                        </p>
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
        )}
      </CardContent>

      {/* <CreateVirtualAccountDialog open={open} onOpenChange={setOpen} /> */}
    </Card>
  );
}
