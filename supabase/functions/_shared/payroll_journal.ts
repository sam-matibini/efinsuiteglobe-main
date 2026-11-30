// Journal entries for eFinMoney payroll lines. Unlike the bank rails, the
// money leaves the employer's eFinMoney wallet, so the credit goes to the
// wallet GL account (configured in Settings → Payments), not the funding bank.
// The partner fee is charged on top of net pay and is recorded on the item.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = { from(table: string): any };

interface JournalArgs {
  organizationId: string;
  batchNumber: string;
  itemId: string;
  employeeName: string;
  amount: number;
  paidAt: string;
}

async function nextJournalReference(sb: Db, orgId: string): Promise<string> {
  const { data } = await sb
    .from('journal_entries')
    .select('reference')
    .eq('organization_id', orgId)
    .like('reference', 'JE-%');
  let maxNum = 0;
  for (const row of (data ?? []) as Array<{ reference: string | null }>) {
    const match = row.reference?.match(/JE-(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number.parseInt(match[1], 10));
  }
  return `JE-${String(maxNum + 1).padStart(4, '0')}`;
}

async function resolveWagesPayable(sb: Db, orgId: string): Promise<string | null> {
  const { data } = await sb
    .from('accounts')
    .select('id, name')
    .eq('organization_id', orgId)
    .eq('account_type', 'liability');
  const rows = (data ?? []) as Array<{ id: string; name: string }>;
  return rows.find((r) => /wages? payable/i.test(r.name))?.id
    ?? rows.find((r) => /payroll liabilit/i.test(r.name))?.id
    ?? null;
}

async function resolveWalletAccount(sb: Db, orgId: string): Promise<string | null> {
  const { data: org } = await sb
    .from('organizations')
    .select('efinconnect_preferences')
    .eq('id', orgId)
    .maybeSingle();
  const configured = (org as { efinconnect_preferences?: Record<string, unknown> | null } | null)
    ?.efinconnect_preferences?.efinmoney_wallet_gl_account_id;
  if (typeof configured === 'string' && configured) return configured;

  const { data } = await sb
    .from('accounts')
    .select('id, code, name')
    .eq('organization_id', orgId)
    .eq('is_active', true);
  const rows = (data ?? []) as Array<{ id: string; code: string; name: string }>;
  return rows.find((r) => r.code.toUpperCase() === 'EFINMONEY_WALLET')?.id
    ?? rows.find((r) => /eFinMoney\s+wallet/i.test(r.name))?.id
    ?? null;
}

/** Post Dr Wages Payable / Cr eFinMoney Wallet for a settled payroll line. */
export async function postEfinPayrollJournal(
  sb: Db,
  args: JournalArgs,
): Promise<{ journalEntryId?: string; skipped?: string }> {
  const [walletAccountId, wagesAccountId] = await Promise.all([
    resolveWalletAccount(sb, args.organizationId),
    resolveWagesPayable(sb, args.organizationId),
  ]);
  if (!walletAccountId || !wagesAccountId) {
    return { skipped: 'wallet_gl_not_configured' };
  }

  const reference = await nextJournalReference(sb, args.organizationId);
  const description = `Payroll ${args.batchNumber} - eFinMoney ${args.employeeName || args.itemId}`;
  const { data: journal, error } = await sb.from('journal_entries').insert([{
    organization_id: args.organizationId,
    entry_date: args.paidAt.slice(0, 10),
    reference,
    description,
    journal_type: 'manual',
    status: 'draft',
  }]).select().single();
  if (error) throw error;

  const { error: linesError } = await sb.from('journal_entry_lines').insert([
    { journal_entry_id: journal.id, account_id: wagesAccountId, debit: args.amount, credit: 0, description: 'Net pay', line_order: 0 },
    { journal_entry_id: journal.id, account_id: walletAccountId, debit: 0, credit: args.amount, description: 'eFinMoney wallet', line_order: 1 },
  ]);
  if (linesError) {
    await sb.from('journal_entries').delete().eq('id', journal.id);
    throw linesError;
  }
  return { journalEntryId: journal.id as string };
}
