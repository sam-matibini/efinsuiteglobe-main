import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { createJournalEntry } from '@/hooks/useJournalEntryCreation';
import { findPayrollAccounts } from '@/lib/payrollJournalPosting';
import {
  advanceStatuses,
  ADVANCE_TYPE_LABELS,
  type AdvanceRecovery,
  type AdvanceStatus,
  type AdvanceType,
  type PayrollAdvance,
} from '@/lib/payroll/payrollAdvances';
import type { Json } from '@/integrations/supabase/types';

export interface AdvanceRow extends AdvanceStatus {
  employeeName: string;
  employeeNumber: string;
  payRunLabels: string[];
}

export interface NewAdvance {
  employee_id: string;
  advance_type: AdvanceType;
  amount: number;
  paid_date: string;
  reference?: string;
  description?: string;
}

export function usePayrollAdvances() {
  const { organization } = useCurrentOrganization();
  const orgId = organization?.id;
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: ['payroll-advances', orgId],
    enabled: !!orgId,
    queryFn: async (): Promise<{ rows: AdvanceRow[]; migrationMissing: boolean }> => {
      const { data: advances, error } = await supabase
        .from('payroll_advances')
        .select('id, employee_id, advance_type, amount, paid_date, reference, description, cancelled_at, employees(first_name, last_name, employee_number)')
        .eq('organization_id', orgId!)
        .order('paid_date', { ascending: false });
      if (error) {
        if (/payroll_advances/.test(error.message) || error.code === '42P01' || error.code === 'PGRST205') return { rows: [], migrationMissing: true };
        throw error;
      }
      const ids = (advances ?? []).map((a) => a.id);
      const { data: recs, error: recErr } = ids.length
        ? await supabase.from('payroll_advance_recoveries').select('advance_id, pay_run_id, amount_recovered, earnings_included, pay_runs(pay_period_end, status)').in('advance_id', ids)
        : { data: [], error: null };
      if (recErr) throw recErr;
      const statuses = advanceStatuses((advances ?? []) as unknown as PayrollAdvance[], (recs ?? []) as unknown as AdvanceRecovery[]);
      const runEnd = new Map((recs ?? []).map((r) => [r.pay_run_id, (r as unknown as { pay_runs?: { pay_period_end?: string } }).pay_runs?.pay_period_end ?? '']));
      const empOf = new Map((advances ?? []).map((a) => [a.id, (a as unknown as { employees?: { first_name: string; last_name: string; employee_number: string } }).employees]));
      return {
        migrationMissing: false,
        rows: statuses.map((st) => {
          const e = empOf.get(st.advance.id);
          return {
            ...st,
            employeeName: e ? `${e.first_name} ${e.last_name}` : 'Unknown employee',
            employeeNumber: e?.employee_number ?? '',
            payRunLabels: st.payRunIds.map((id) => {
              const end = runEnd.get(id);
              return end ? new Date(`${end}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : 'Pay run';
            }),
          };
        }),
      };
    },
  });

  const ledger = useQuery({
    queryKey: ['payroll-advance-accounts', orgId],
    enabled: !!orgId,
    queryFn: async () => {
      const a = await findPayrollAccounts(orgId!);
      return { staffAdvances: a.staffAdvances ?? null, cash: a.cash ?? null };
    },
  });

  const create = useMutation({
    mutationFn: async ({ advances, postToLedger }: { advances: NewAdvance[]; postToLedger: boolean }) => {
      if (!orgId) throw new Error('No organisation selected');
      const rows = advances.map((a) => ({ ...a, organization_id: orgId, amount: Math.round(a.amount * 100) / 100 }));
      const { data, error } = await supabase.from('payroll_advances').insert(rows).select('id, amount, paid_date, advance_type, reference');
      if (error) throw error;
      // Optional: Dr Staff advances / Cr Bank for each payment date, so the pay run's credit clears it.
      const accounts = ledger.data;
      if (postToLedger && accounts?.staffAdvances && accounts.cash && data?.length) {
        const byDate = new Map<string, typeof data>();
        for (const a of data) byDate.set(a.paid_date, [...(byDate.get(a.paid_date) ?? []), a]);
        for (const [date, items] of byDate) {
          const total = Math.round(items.reduce((s, i) => s + Number(i.amount), 0) * 100) / 100;
          const jeId = await createJournalEntry({
            organizationId: orgId,
            date,
            description: `Payroll advances paid (${items.length})`,
            reference: `ADV-${date}-${items[0].id.slice(0, 6)}`,
            journalType: 'payroll',
            status: 'posted',
            lines: [
              { account_id: accounts.staffAdvances.id, debit: total, credit: 0, memo: items.map((i) => ADVANCE_TYPE_LABELS[i.advance_type as AdvanceType]).filter((v, idx, arr) => arr.indexOf(v) === idx).join(', '), source_document_type: 'payroll_advance', source_document_id: items[0].id },
              { account_id: accounts.cash.id, debit: 0, credit: total, memo: 'Advances paid to employees', source_document_type: 'payroll_advance', source_document_id: items[0].id },
            ],
          });
          await supabase.from('payroll_advances').update({ journal_entry_id: jeId }).in('id', items.map((i) => i.id));
        }
      }
      return data?.length ?? 0;
    },
    onSuccess: (n) => {
      toast.success(`${n} advance${n === 1 ? '' : 's'} recorded. They will be included in the next pay run.`);
      qc.invalidateQueries({ queryKey: ['payroll-advances'] });
    },
    onError: (e: Error) => toast.error(e.message || 'Could not record advances'),
  });

  const cancel = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const { error } = await supabase.from('payroll_advances').update({ cancelled_at: new Date().toISOString(), cancelled_reason: reason || null }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Advance cancelled');
      qc.invalidateQueries({ queryKey: ['payroll-advances'] });
    },
    onError: (e: Error) => toast.error(e.message || 'Could not cancel the advance'),
  });

  const setPolicy = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      if (!orgId) throw new Error('No organisation selected');
      const current = (organization?.payroll_policy && typeof organization.payroll_policy === 'object' ? organization.payroll_policy : {}) as Record<string, unknown>;
      const { error } = await supabase.from('organizations').update({ payroll_policy: { ...current, ...patch } as Json }).eq('id', orgId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('Payroll policy updated');
      qc.invalidateQueries({ queryKey: ['organizations'] });
    },
    onError: (e: Error) => toast.error(e.message || 'Could not update the policy'),
  });

  return { list, ledger, create, cancel, setPolicy };
}
