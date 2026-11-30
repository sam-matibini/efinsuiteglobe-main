import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useOrganizationContext } from './useOrganizationContext';
import { useAuth } from './useAuth';
import { toast } from 'sonner';
import {
  efinMoneyApi, EfinMoneyError, efinCountryCode, efinCountryRule, efinCurrencyForCountry,
  efinDefaultMethod,
} from '@/lib/efinmoney';

export type PayrollBatchStatus =
  | 'draft' | 'approved' | 'processing' | 'completed' | 'partial' | 'failed' | 'cancelled';
export type PayrollBatchProvider =
  | 'stripe' | 'plaid' | 'manual' | 'wire' | 'cheque' | 'wallet' | 'paysafe_eft' | 'paysafe_card'
  | 'wise_eft' | 'wise_etransfer' | 'wise_card' | 'efinmoney';
export type Rail =
  | 'instant' | 'ach' | 'eft' | 'wire' | 'wallet_stripe' | 'wallet_paddle' | 'cheque' | 'manual' | 'card'
  | 'wise_eft' | 'wise_etransfer' | 'wallet_efinmoney';
export type ApprovalState =
  | 'draft' | 'pending_review' | 'pending_approval' | 'approved' | 'rejected';

export interface PayrollPaymentBatch {
  id: string;
  organization_id: string;
  pay_run_id: string;
  batch_number: string;
  pay_date: string;
  funding_bank_account_id: string | null;
  total_net: number;
  currency: string;
  status: PayrollBatchStatus;
  provider: PayrollBatchProvider;
  provider_batch_id: string | null;
  approval_state: ApprovalState;
  originator_id: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  notes: string | null;
  journal_entry_id: string | null;
  efinmoney_batch_id: string | null;
  efinmoney_status: string | null;
  efinmoney_totals: Array<{ currency: string; count: number; amount: number; fees: number; debit: number }>;
  efinmoney_approval_mode: string | null;
  efinmoney_error: string | null;
  efinmoney_error_code: string | null;
  efinmoney_submitted_at: string | null;
  efinmoney_completed_at: string | null;
  efinmoney_last_event_at: string | null;
  efinmoney_last_synced_at: string | null;
  created_at: string;
}

export interface PayrollPaymentItem {
  id: string;
  batch_id: string;
  pay_stub_id: string | null;
  employee_id: string | null;
  amount: number;
  currency: string;
  rail: Rail;
  destination_institution: string | null;
  destination_transit: string | null;
  destination_account_masked: string | null;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'reversed';
  provider_transfer_id: string | null;
  failure_reason: string | null;
  journal_entry_id: string | null;
  paid_at: string | null;
  efinmoney_item_id: string | null;
  efinmoney_status: string | null;
  efinmoney_fee: number | null;
  fee_is_final: boolean;
  country: string | null;
  payout_method: 'bank' | 'mobile_money' | null;
  bank_code: string | null;
  bank_name: string | null;
  mobile_network: string | null;
  payout_phone: string | null;
  employee_ref: string | null;
}

export interface CreatePayrollBatchInput {
  pay_run_id: string;
  pay_date: string;
  funding_bank_account_id?: string | null;
  currency?: string;
  provider: PayrollBatchProvider;
  notes?: string | null;
  default_rail?: Rail;
}

function mask(acc: string | null | undefined): string | null {
  if (!acc) return null;
  const s = String(acc);
  return s.length <= 3 ? `***${s}` : `***${s.slice(-3)}`;
}

interface StubEmployee {
  first_name?: string | null;
  last_name?: string | null;
  employee_number?: string | null;
  email?: string | null;
  country?: string | null;
  phone?: string | null;
  bank_institution?: string | null;
  bank_transit?: string | null;
  bank_account?: string | null;
}

function employeeOf(row: unknown): StubEmployee | null {
  const employee = (row as { employee?: StubEmployee | StubEmployee[] | null })?.employee;
  return Array.isArray(employee) ? employee[0] ?? null : employee ?? null;
}

/** Default employee payout rail implied by the batch provider. */
export function providerDefaultRail(provider: PayrollBatchProvider): Rail {
  switch (provider) {
    case 'wise_eft': return 'wise_eft';
    case 'wise_etransfer': return 'wise_etransfer';
    case 'wise_card': return 'card';
    case 'efinmoney': return 'wallet_efinmoney';
    case 'wallet': return 'wallet_stripe';
    case 'paysafe_eft': return 'eft';
    case 'paysafe_card': return 'card';
    case 'wire': return 'wire';
    case 'cheque': return 'cheque';
    case 'manual': return 'manual';
    default: return 'ach';
  }
}

export function usePayrollPaymentBatches() {
  const { currentOrganization } = useOrganizationContext();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const orgId = currentOrganization?.id;

  const query = useQuery({
    queryKey: ['payroll-payment-batches', orgId],
    enabled: !!orgId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('payroll_payment_batches' as never)
        .select('*')
        .eq('organization_id', orgId!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as PayrollPaymentBatch[];
    },
    // Webhooks write the rows; polling keeps in-flight progress visible if a
    // delivery is still on eFinMoney's retry schedule.
    refetchInterval: (q) => {
      const active = (q.state.data ?? []).some((b) =>
        ['awaiting_approval', 'approved', 'processing'].includes(b.efinmoney_status ?? '') ||
        (b.provider === 'efinmoney' && ['draft', 'approved', 'processing'].includes(b.status)));
      return active ? 15_000 : false;
    },
  });

  const create = useMutation({
    mutationFn: async (input: CreatePayrollBatchInput) => {
      if (!orgId) throw new Error('No organization');

      // Pull stubs + employees for the pay run
      const { data: stubs, error: stubsErr } = await supabase
        .from('pay_stubs')
        .select('id, employee_id, net_pay, employee:employees(id, first_name, last_name, employee_number, email, country, phone, bank_institution, bank_transit, bank_account)')
        .eq('pay_run_id', input.pay_run_id);
      if (stubsErr) throw stubsErr;
      if (!stubs || stubs.length === 0) throw new Error('No pay stubs found for this pay run');

      const isEfin = input.provider === 'efinmoney';
      const efinCountries = isEfin
        ? [...new Set(stubs.map((r) => efinCountryCode(employeeOf(r)?.country)).filter(Boolean))]
        : [];
      const batchCurrency = input.currency ?? (isEfin
        ? (efinCountries.length === 1 ? efinCurrencyForCountry(efinCountries[0]) ?? 'MULTI' : 'MULTI')
        : 'CAD');

      const total = stubs.reduce((s, r) => s + Number((r as { net_pay: number }).net_pay || 0), 0);
      const batchNumber = `PAY-${input.pay_date.replace(/-/g, '')}-${Date.now().toString().slice(-6)}`;

      // Determine initial approval state via org policy
      const { data: org } = await supabase
        .from('organizations')
        .select('treasury_approval_policy')
        .eq('id', orgId)
        .single();
      const policy = (org?.treasury_approval_policy as {
        dual_control?: boolean; approval_threshold?: number;
      } | null) ?? {};
      const requiresWorkflow = policy.dual_control || total >= (policy.approval_threshold ?? Infinity);
      const initialState: ApprovalState = requiresWorkflow ? 'pending_review' : 'approved';

      const { data: batch, error: batchErr } = await supabase
        .from('payroll_payment_batches' as never)
        .insert({
          organization_id: orgId,
          pay_run_id: input.pay_run_id,
          batch_number: batchNumber,
          pay_date: input.pay_date,
          funding_bank_account_id: input.funding_bank_account_id ?? null,
          total_net: total,
          currency: batchCurrency,
          status: 'draft',
          provider: input.provider,
          approval_state: initialState,
          originator_id: user?.id,
          notes: input.notes ?? null,
          created_by: user?.id,
        } as never)
        .select()
        .single();
      if (batchErr) throw batchErr;

      const defaultRail: Rail = input.default_rail ?? providerDefaultRail(input.provider);
      const items = stubs.map((r) => {
        const emp = employeeOf(r);
        const hasBank = !!(emp?.bank_institution && emp?.bank_transit && emp?.bank_account);
        // e-Transfer and wallet rails don't need bank coordinates; bank rails fall back to cheque.
        const railNeedsBank = !['wise_etransfer', 'wallet_efinmoney', 'wallet_stripe', 'wallet_paddle', 'cheque', 'manual', 'card'].includes(defaultRail);
        const country = isEfin ? efinCountryCode(emp?.country) : null;
        const method = isEfin ? efinDefaultMethod(country) : null;
        return {
          batch_id: (batch as { id: string }).id,
          pay_stub_id: (r as { id: string }).id,
          employee_id: (r as { employee_id: string }).employee_id,
          amount: Number((r as { net_pay: number }).net_pay || 0),
          currency: country ? efinCurrencyForCountry(country) ?? batchCurrency : batchCurrency,
          rail: (railNeedsBank && !hasBank ? 'cheque' : defaultRail) as Rail,
          destination_institution: emp?.bank_institution ?? null,
          destination_transit: emp?.bank_transit ?? null,
          destination_account_masked: mask(emp?.bank_account),
          status: 'pending',
          // eFinMoney recipient defaults; the batch detail screen lets the
          // employer fix bank codes / mobile-money details before sending.
          ...(isEfin ? {
            country,
            payout_method: method,
            bank_name: emp?.bank_institution ?? null,
            mobile_network: method === 'mobile_money'
              ? (efinCountryRule(country)?.networks[0] ?? null)
              : null,
            payout_phone: method === 'mobile_money' ? emp?.phone ?? null : null,
            employee_ref: emp?.employee_number ?? null,
          } : {}),
        };
      });

      const { error: itemsErr } = await supabase
        .from('payroll_payment_items' as never)
        .insert(items as never);
      if (itemsErr) throw itemsErr;
      return batch as PayrollPaymentBatch;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payroll-payment-batches', orgId] });
      toast.success('Payroll payment batch created');
    },
    onError: (e: Error) => toast.error(`Failed: ${e.message}`),
  });

  const process = useMutation({
    mutationFn: async (batchId: string) => {
      const batch = query.data?.find((b) => b.id === batchId);
      if (batch?.provider === 'efinmoney') {
        if (!orgId) throw new Error('No organization');
        return efinMoneyApi.submitPayrollBatch(orgId, batchId);
      }
      const { data, error } = await supabase.functions.invoke('treasury-pay-payroll-batch', {
        body: { batch_id: batchId },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['payroll-payment-batches', orgId] });
      queryClient.invalidateQueries({ queryKey: ['payroll-payment-items'] });
      if ((result as { status?: string })?.status === 'awaiting_approval') {
        toast.success('Sent to eFinMoney — waiting for the employer to approve');
      } else {
        toast.success('Payroll batch processed');
      }
    },
    onError: (e: Error | EfinMoneyError) => {
      if (e instanceof EfinMoneyError && e.problems?.length) {
        toast.error(`${e.message}: ${e.problems.join('; ')}`);
      } else {
        toast.error(`Failed: ${e.message}`);
      }
    },
  });

  const syncEfinMoney = useMutation({
    mutationFn: (batchId: string) => {
      if (!orgId) throw new Error('No organization');
      return efinMoneyApi.syncPayrollBatch(orgId, batchId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payroll-payment-batches', orgId] });
      queryClient.invalidateQueries({ queryKey: ['payroll-payment-items'] });
      toast.success('eFinMoney status refreshed');
    },
    onError: (e: Error) => toast.error(`Could not sync: ${e.message}`),
  });

  const cancelEfinMoney = useMutation({
    mutationFn: (batchId: string) => {
      if (!orgId) throw new Error('No organization');
      return efinMoneyApi.cancelPayrollBatch(orgId, batchId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payroll-payment-batches', orgId] });
      toast.success('Payroll batch cancelled in eFinMoney');
    },
    onError: (e: Error) => toast.error(`Could not cancel: ${e.message}`),
  });

  return { batches: query.data ?? [], isLoading: query.isLoading, create, process, syncEfinMoney, cancelEfinMoney };
}

export function usePayrollPaymentItems(batchId: string | undefined) {
  return useQuery({
    queryKey: ['payroll-payment-items', batchId],
    enabled: !!batchId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('payroll_payment_items' as never)
        .select('*')
        .eq('batch_id', batchId!)
        .order('created_at');
      if (error) throw error;
      return (data ?? []) as unknown as PayrollPaymentItem[];
    },
    refetchInterval: (q) =>
      (q.state.data ?? []).some((i) => i.status === 'processing' || ['pending', 'processing'].includes(i.efinmoney_status ?? ''))
        ? 15_000
        : false,
  });
}
