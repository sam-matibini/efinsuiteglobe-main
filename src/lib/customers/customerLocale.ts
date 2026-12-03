/**
 * Country, state/province, postal code and currency for customers, taken from the
 * app's country settings (data/countryLocalizations) and the organisation's own
 * country and base currency.
 */
import { COUNTRY_LOCALIZATIONS, getCountryLocalization, type JurisdictionOption } from '@/data/countryLocalizations';

/** A stored country ("NG", "Nigeria", "") as a supported code; blank → the organisation's country. */
export function customerCountryCode(stored: string | null | undefined, orgCountry?: string | null): string {
  const pick = (v: string | null | undefined) => {
    const t = (v ?? '').trim();
    if (!t) return '';
    const upper = t.toUpperCase();
    if (COUNTRY_LOCALIZATIONS[upper]) return upper;
    return Object.values(COUNTRY_LOCALIZATIONS).find((c) => c.name.toLowerCase() === t.toLowerCase())?.code ?? '';
  };
  return pick(stored) || pick(orgCountry) || 'CA';
}

export interface CustomerLocale {
  code: string;
  name: string;
  currency: string;
  jurisdictionLabel: string;
  jurisdictions: JurisdictionOption[];
  postalCodeLabel: string;
  postalCodePlaceholder: string;
  taxNumberLabel: string;
  taxNumberPlaceholder: string;
}

export function customerLocale(countryCode: string): CustomerLocale {
  const loc = getCountryLocalization(countryCode);
  const tax = loc.taxTypes.find((t) => t.registrationLabel) ?? null;
  return {
    code: loc.code,
    name: loc.name,
    currency: loc.currency,
    jurisdictionLabel: loc.jurisdictionLabel || 'Province / State',
    jurisdictions: [...loc.jurisdictions].sort((a, b) => a.name.localeCompare(b.name)),
    postalCodeLabel: loc.postalCodeLabel || 'Postal Code',
    postalCodePlaceholder: loc.postalCodePlaceholder || '',
    taxNumberLabel: tax?.registrationLabel || 'Tax Number',
    taxNumberPlaceholder: tax?.registrationPlaceholder || '',
  };
}

/**
 * A stored state/province as a code in the country's list ("LA", "Lagos" → "LA").
 * Unknown values are kept as they are so nothing is lost on save.
 */
export function customerJurisdictionCode(stored: string | null | undefined, countryCode: string): string {
  const t = (stored ?? '').trim();
  if (!t) return '';
  const list = getCountryLocalization(countryCode).jurisdictions;
  return list.find((j) => j.code.toLowerCase() === t.toLowerCase())?.code
    ?? list.find((j) => j.name.toLowerCase() === t.toLowerCase())?.code
    ?? t;
}

/**
 * When a customer's currency belongs to a single other country (NGN → Nigeria), that country,
 * so the form can offer to fix a mismatched country. Shared currencies (EUR, XOF…) give null.
 */
export function countryForCurrency(currency: string | null | undefined, countryCode: string): { code: string; name: string } | null {
  if (!currency) return null;
  const matches = Object.values(COUNTRY_LOCALIZATIONS).filter((c) => c.currency === currency);
  if (matches.length !== 1 || matches[0].code === countryCode) return null;
  return { code: matches[0].code, name: matches[0].name };
}
