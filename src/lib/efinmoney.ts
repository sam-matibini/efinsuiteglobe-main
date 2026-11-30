/**
 * Client for the `efinmoney` edge function (ported from eFinAuto).
 *
 * Each organization connects its own eFinMoney account. The link token stays
 * encrypted on the server; the browser only ever sees status, balances and
 * virtual account details.
 */
import { supabase } from '@/integrations/supabase/client';

export interface EfinMoneyStatus {
  status: 'connected' | 'disconnected';
  reconnect_required?: boolean;
  link_id?: string;
  scopes?: string[];
  connected_at?: string;
  account?: {
    type?: string | null;
    name?: string | null;
    legal_name?: string | null;
    country?: string | null;
  };
}

export interface EfinMoneyBalance {
  currency: string;
  currency_name?: string;
  balance: number | string;
  is_default?: boolean;
  status?: string;
}

export interface EfinMoneyAccount {
  id: string;
  bank_name?: string | null;
  account_name?: string | null;
  account_number?: string | null;
  currency?: string | null;
  status?: string | null;
  is_permanent?: boolean;
  expires_at?: string | null;
  balance?: number | { amount?: number } | null;
  bank_details?: Record<string, string | null | undefined> | null;
}

export interface EfinMoneyPayrollCountry {
  code: string;
  currency: string;
  bank?: boolean;
  mobile_money_networks?: string[];
  networks?: string[];
  [key: string]: unknown;
}

export interface EfinMoneyPayrollSettings {
  auto_approve?: boolean | { enabled?: boolean; limit?: number | null; [key: string]: unknown };
  wallets?: Array<{ currency?: string; balance?: number | string | null; status?: string | null; [key: string]: unknown }>;
  countries?: EfinMoneyPayrollCountry[];
  max_items?: number;
  [key: string]: unknown;
}

export interface EfinMoneyPayrollBatch {
  id: string;
  reference: string;
  status: string;
  currency?: string | null;
  item_count?: number;
  totals?: Array<{ currency: string; count: number; amount: number; fees: number; debit: number }>;
  total_amount?: number | null;
  total_fees?: number | null;
  total_debit?: number | null;
  items?: Array<{
    id: string;
    reference: string;
    status: string;
    amount: number;
    currency: string;
    fee?: number | null;
    fee_is_final?: boolean;
    failure_reason?: string | null;
    paid_at?: string | null;
    [key: string]: unknown;
  }>;
  idempotent_replay?: boolean;
  already_submitted?: boolean;
  local_status?: string;
  [key: string]: unknown;
}

export class EfinMoneyError extends Error {
  code?: string;
  problems?: string[];
  reconnectRequired?: boolean;
  requestId?: string;
  constructor(message: string, code?: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    if (Array.isArray(details.problems)) this.problems = details.problems as string[];
    this.reconnectRequired = details.reconnect_required === true || code === 'reconnect_required';
    if (typeof details.request_id === 'string') this.requestId = details.request_id;
  }
}

/**
 * functions-js throws a generic "non-2xx" error; the function's own message
 * lives in the unread Response on `error.context`.
 */
async function readFunctionError(error: unknown): Promise<EfinMoneyError> {
  const ctx = (error as { context?: Response })?.context;
  try {
    const body = await ctx?.clone().json();
    if (body?.error) return new EfinMoneyError(String(body.error), body.code ?? body.error, body);
  } catch {
    /* not JSON */
  }
  return new EfinMoneyError((error as Error)?.message || 'eFinMoney request failed');
}

async function call<T>(
  action: string,
  payload: Record<string, unknown> = {},
  functionName = 'efinmoney',
): Promise<T> {
  const { data, error } = await supabase.functions.invoke(functionName, {
    body: { action, ...payload },
  });
  if (error) throw await readFunctionError(error);
  if (data && data.success === false) {
    throw new EfinMoneyError(data.error || 'efinmoney_error', data.code || data.error, data);
  }
  return (data?.data !== undefined ? data.data : data) as T;
}

export const efinMoneyApi = {
  start: (organizationId: string) =>
    call<{ link_url: string; session_id: string; expires_at: string }>('start', { organization_id: organizationId }),
  complete: (state: string, session_id: string, code: string) =>
    call<{ status: string }>('complete', { state, session_id, code }),
  cancel: (state: string) => call<void>('cancel', { state }),
  status: (organizationId: string) => call<EfinMoneyStatus>('status', { organization_id: organizationId }),
  accounts: (organizationId: string) => call<EfinMoneyAccount[]>('accounts', { organization_id: organizationId }),
  balances: (organizationId: string) => call<EfinMoneyBalance[]>('balances', { organization_id: organizationId }),
  disconnect: (organizationId: string) => call<void>('disconnect', { organization_id: organizationId }),
  rates: (organizationId: string, base: string, symbols?: string[] | string) =>
    call<Record<string, number>>('rates', { organization_id: organizationId, base, symbols }),
  payrollSettings: (organizationId: string) =>
    call<EfinMoneyPayrollSettings>('settings', { organization_id: organizationId }, 'efinmoney-payroll'),
  submitPayrollBatch: (organizationId: string, batchId: string) =>
    call<EfinMoneyPayrollBatch>('submit', { organization_id: organizationId, batch_id: batchId }, 'efinmoney-payroll'),
  syncPayrollBatch: (organizationId: string, batchId: string) =>
    call<EfinMoneyPayrollBatch>('sync', { organization_id: organizationId, batch_id: batchId }, 'efinmoney-payroll'),
  cancelPayrollBatch: (organizationId: string, batchId: string) =>
    call<EfinMoneyPayrollBatch>('cancel', { organization_id: organizationId, batch_id: batchId }, 'efinmoney-payroll'),
};

/** Currencies eFinMoney payment links accept. */
export const EFINMONEY_CURRENCIES = ['CAD', 'USD', 'NGN', 'GHS', 'KES', 'ZMW'] as const;

/** Countries eFinMoney payroll can pay (partner developer handoff). */
export const EFINMONEY_PAYROLL_COUNTRIES = [
  { code: 'NG', currency: 'NGN', bank: true, networks: [] as string[], names: ['nigeria'] },
  { code: 'GH', currency: 'GHS', bank: true, networks: ['mtn_mobile', 'vodafone_money', 'airteltigo_money'], names: ['ghana'] },
  { code: 'KE', currency: 'KES', bank: false, networks: ['mpesa'], names: ['kenya'] },
  { code: 'UG', currency: 'UGX', bank: false, networks: ['mtn_mobile', 'airtel_money'], names: ['uganda'] },
  { code: 'TZ', currency: 'TZS', bank: false, networks: ['mpesa'], names: ['tanzania'] },
  { code: 'ZM', currency: 'ZMW', bank: false, networks: ['mtn_mobile', 'airtel_money', 'zamtel_money'], names: ['zambia'] },
  { code: 'RW', currency: 'RWF', bank: false, networks: ['mtn_mobile'], names: ['rwanda'] },
  { code: 'CM', currency: 'XAF', bank: false, networks: ['mtn_mobile'], names: ['cameroon'] },
  { code: 'SN', currency: 'XOF', bank: false, networks: ['mobile_money'], names: ['senegal'] },
  { code: 'ZA', currency: 'ZAR', bank: true, networks: [] as string[], names: ['south africa', 'southafrica'] },
] as const;

export function efinCountryCode(value?: string | null): string | null {
  const upper = String(value ?? '').trim().toUpperCase();
  const lower = upper.toLowerCase();
  return EFINMONEY_PAYROLL_COUNTRIES.find((c) =>
    c.code === upper || c.names.some((n) => n === lower || n.toUpperCase() === upper))?.code ?? null;
}

export function efinCountryRule(code?: string | null) {
  return EFINMONEY_PAYROLL_COUNTRIES.find((c) => c.code === code) ?? null;
}

export function efinCurrencyForCountry(code?: string | null): string | null {
  return efinCountryRule(code)?.currency ?? null;
}

export function efinDefaultMethod(code?: string | null): 'bank' | 'mobile_money' {
  return efinCountryRule(code)?.bank ? 'bank' : 'mobile_money';
}
