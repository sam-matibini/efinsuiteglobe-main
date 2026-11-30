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

export class EfinMoneyError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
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
    if (body?.error) return new EfinMoneyError(String(body.error), body.code ?? body.error);
  } catch {
    /* not JSON */
  }
  return new EfinMoneyError((error as Error)?.message || 'eFinMoney request failed');
}

async function call<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('efinmoney', {
    body: { action, ...payload },
  });
  if (error) throw await readFunctionError(error);
  if (data && data.success === false) {
    throw new EfinMoneyError(data.error || 'efinmoney_error', data.code || data.error);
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
};

/** Currencies eFinMoney payment links accept. */
export const EFINMONEY_CURRENCIES = ['CAD', 'USD', 'NGN', 'GHS', 'KES', 'ZMW'] as const;
