/**
 * Country-aware sales-tax wording for invoices and other sales documents.
 *
 * Canada keeps GST/HST + PST. Every other country takes its label from its
 * localization: Nigeria and most of Africa get "VAT", Morocco "TVA", Spain
 * "IVA", the US "Sales Tax", and so on.
 */
import { getCountryLocalization } from '@/data/countryLocalizations';
import { resolveCountryCode } from '@/lib/payroll/countryCode';

export interface SalesTaxLabels {
  countryCode: string;
  /** True when the Canadian GST/HST + PST split applies. */
  isCanada: boolean;
  /** Main sales tax name, e.g. "GST/HST", "VAT", "Sales Tax". */
  taxLabel: string;
  /** Prefix for the seller's tax registration number, e.g. "GST/HST#", "TIN". */
  registrationLabel: string;
  /** Standard rate from the country localization (0 when none is levied). */
  standardRate: number;
}

export function getSalesTaxLabels(country: unknown): SalesTaxLabels {
  const countryCode = resolveCountryCode(country, 'CA');

  if (countryCode === 'CA') {
    return { countryCode, isCanada: true, taxLabel: 'GST/HST', registrationLabel: 'GST/HST#', standardRate: 13 };
  }

  const loc = getCountryLocalization(countryCode);
  const salesType = loc.taxTypes.find((t) => (t.appliesTo ?? 'both') !== 'purchases' && t.code !== 'NONE');

  let taxLabel = (loc.taxRegimes[0] || '').replace(/\s*\(.*\)\s*$/, '').trim();
  if (countryCode === 'US') taxLabel = 'Sales Tax';
  if (!taxLabel || /^no\b/i.test(taxLabel)) taxLabel = salesType ? salesType.code : 'Tax';

  return {
    countryCode,
    isCanada: false,
    taxLabel,
    registrationLabel: salesType?.registrationLabel || 'Tax ID',
    standardRate: salesType?.defaultRate ?? 0,
  };
}

/** "VAT (7.5%)" when every taxed line shares one rate, otherwise just "VAT". */
export function taxLabelWithRate(label: string, lineRates: Array<number | null | undefined>): string {
  const rates = Array.from(new Set(lineRates.map((r) => Number(r) || 0).filter((r) => r > 0)));
  return rates.length === 1 ? `${label} (${rates[0]}%)` : label;
}
