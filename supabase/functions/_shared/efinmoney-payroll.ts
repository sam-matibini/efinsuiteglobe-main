// Shared eFinMoney payroll helpers: recipient validation, line mapping and
// partner-status translation. Used by `efinmoney-payroll` (submit/sync) and
// `efinmoney-webhook` (signed event processing).

export interface PayrollCountry {
  code: string;
  currency: string;
  bank: boolean;
  networks: string[];
  dialCode: string;
  names: string[];
}

/** Countries the partner API can pay, from the eFinMoney payroll developer handoff. */
export const PAYROLL_COUNTRIES: PayrollCountry[] = [
  { code: 'NG', currency: 'NGN', bank: true, networks: [], dialCode: '234', names: ['nigeria', 'nga'] },
  { code: 'GH', currency: 'GHS', bank: true, networks: ['mtn_mobile', 'vodafone_money', 'airteltigo_money'], dialCode: '233', names: ['ghana', 'gha'] },
  { code: 'KE', currency: 'KES', bank: false, networks: ['mpesa'], dialCode: '254', names: ['kenya', 'ken'] },
  { code: 'UG', currency: 'UGX', bank: false, networks: ['mtn_mobile', 'airtel_money'], dialCode: '256', names: ['uganda', 'uga'] },
  { code: 'TZ', currency: 'TZS', bank: false, networks: ['mpesa'], dialCode: '255', names: ['tanzania', 'tza'] },
  { code: 'ZM', currency: 'ZMW', bank: false, networks: ['mtn_mobile', 'airtel_money', 'zamtel_money'], dialCode: '260', names: ['zambia', 'zmb'] },
  { code: 'RW', currency: 'RWF', bank: false, networks: ['mtn_mobile'], dialCode: '250', names: ['rwanda', 'rwa'] },
  { code: 'CM', currency: 'XAF', bank: false, networks: ['mtn_mobile'], dialCode: '237', names: ['cameroon', 'cmr'] },
  { code: 'SN', currency: 'XOF', bank: false, networks: ['mobile_money'], dialCode: '221', names: ['senegal', 'sen'] },
  { code: 'ZA', currency: 'ZAR', bank: true, networks: [], dialCode: '27', names: ['south africa', 'southafrica', 'zaf'] },
];

export function countryRule(value: unknown): PayrollCountry | null {
  const upper = String(value ?? '').trim().toUpperCase();
  const lower = upper.toLowerCase();
  if (!upper) return null;
  return PAYROLL_COUNTRIES.find((c) =>
    c.code === upper || c.names.some((n) => n === lower || n.toUpperCase() === upper)
  ) ?? null;
}

export function currencyForCountry(value: unknown): string | null {
  return countryRule(value)?.currency ?? null;
}

export function defaultPayoutMethod(country: PayrollCountry): 'bank' | 'mobile_money' {
  return country.bank ? 'bank' : 'mobile_money';
}

export function allowedNetworks(countryCode: string): string[] {
  return countryRule(countryCode)?.networks ?? [];
}

/** Bring a phone number into the international format the partner API expects. */
export function normalizePhone(raw: unknown, countryCode: string): string | null {
  const rule = countryRule(countryCode);
  if (!rule) return null;
  let value = String(raw ?? '').trim().replace(/[\s().-]/g, '');
  if (!value) return null;
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  if (value.startsWith('+')) return /^\+\d{8,15}$/.test(value) ? value : null;
  if (value.startsWith(rule.dialCode)) value = `+${value}`;
  else if (value.startsWith('0')) value = `+${rule.dialCode}${value.slice(1)}`;
  else value = `+${rule.dialCode}${value}`;
  return /^\+\d{8,15}$/.test(value) ? value : null;
}

export interface PayrollLineSource {
  id: string;
  amount: number | string;
  country?: string | null;
  payout_method?: string | null;
  bank_code?: string | null;
  bank_name?: string | null;
  mobile_network?: string | null;
  payout_phone?: string | null;
  employee_ref?: string | null;
  employee?: {
    first_name?: string | null;
    last_name?: string | null;
    employee_number?: string | null;
    email?: string | null;
    country?: string | null;
    phone?: string | null;
    bank_account?: string | null;
    bank_institution?: string | null;
  } | null;
}

export interface EfinPayrollLine {
  reference: string;
  employee_name: string;
  employee_ref?: string;
  amount: number;
  country: string;
  method: 'bank' | 'mobile_money';
  account_number?: string;
  bank_code?: string;
  bank_name?: string;
  network?: string;
  phone?: string;
  email?: string;
}

/**
 * Build partner line items. Problems are collected for every line at once,
 * so the caller can show them all before anything is posted.
 */
export function buildPayrollLines(
  items: PayrollLineSource[],
): { lines: EfinPayrollLine[]; problems: string[] } {
  const problems: string[] = [];
  const lines: EfinPayrollLine[] = [];

  if (items.length < 1 || items.length > 500) {
    problems.push('A payroll batch must contain between 1 and 500 payments');
    return { lines: [], problems };
  }

  const seen = new Set<string>();
  items.forEach((item, index) => {
    const name = `${item.employee?.first_name ?? ''} ${item.employee?.last_name ?? ''}`.trim();
    const employeeName = name || `Employee ${index + 1}`;
    if (seen.has(item.id)) problems.push(`items[${index}].reference must be unique`);
    seen.add(item.id);
    if (!employeeName || employeeName.startsWith('Employee ')) {
      problems.push(`items[${index}].employee_name is required`);
    }

    const country = countryRule(item.country ?? item.employee?.country);
    if (!country) {
      problems.push(`items[${index}].country must be a supported ISO-2 country code`);
      return;
    }

    const amount = Math.round(Number(item.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      problems.push(`items[${index}].amount must be greater than zero`);
    }

    const method = (item.payout_method ?? defaultPayoutMethod(country)) as 'bank' | 'mobile_money';
    if (method !== 'bank' && method !== 'mobile_money') {
      problems.push(`items[${index}].method must be bank or mobile_money`);
      return;
    }
    if (method === 'bank' && !country.bank) {
      problems.push(`items[${index}].method bank is not available in ${country.code}`);
      return;
    }
    if (method === 'mobile_money' && !country.networks.length) {
      problems.push(`items[${index}].method mobile_money is not available in ${country.code}`);
      return;
    }

    const line: EfinPayrollLine = {
      reference: item.id,
      employee_name: employeeName,
      employee_ref: item.employee_ref ?? item.employee?.employee_number ?? undefined,
      amount,
      country: country.code,
      method,
      email: item.employee?.email ?? undefined,
    };

    if (method === 'bank') {
      const account = String(item.employee?.bank_account ?? '').trim();
      if (!account) problems.push(`items[${index}].account_number is required for bank payments`);
      if (country.code === 'NG' && !/^\d{10}$/.test(account)) {
        problems.push(`items[${index}].account_number must be the 10-digit NUBAN for Nigerian banks`);
      }
      const bankCode = String(item.bank_code ?? '').trim();
      if (country.code === 'NG' && !bankCode) {
        problems.push(`items[${index}].bank_code is required for Nigerian banks`);
      }
      line.account_number = account || undefined;
      line.bank_code = bankCode || undefined;
      line.bank_name = item.bank_name ?? item.employee?.bank_institution ?? undefined;
    } else {
      const network = String(item.mobile_network ?? '').trim();
      if (!network) {
        problems.push(`items[${index}].network is required (${country.networks.join(', ')})`);
      } else if (!country.networks.includes(network)) {
        problems.push(`items[${index}].network must be one of ${country.networks.join(', ')} for ${country.code}`);
      }
      const phone = normalizePhone(item.payout_phone ?? item.employee?.phone, country.code);
      if (!phone) problems.push(`items[${index}].phone must be international format for ${country.code}`);
      line.network = network || undefined;
      line.phone = phone ?? undefined;
    }

    lines.push(line);
  });

  return { lines, problems };
}

/** Partner batch status -> local `payroll_payment_batches.status`. */
export function localBatchStatus(partnerStatus: string | null | undefined): string | null {
  switch (partnerStatus) {
    case 'awaiting_approval':
    case 'approved':
    case 'processing':
      return 'processing';
    case 'completed':
      return 'completed';
    case 'partially_completed':
      return 'partial';
    case 'failed':
      return 'failed';
    case 'cancelled':
    case 'rejected':
      return 'cancelled';
    default:
      return null;
  }
}

/** Partner item status -> local `payroll_payment_items.status`. */
export function localItemStatus(partnerStatus: string | null | undefined): string | null {
  switch (partnerStatus) {
    case 'paid':
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'pending':
    case 'processing':
      return 'processing';
    default:
      return null;
  }
}
