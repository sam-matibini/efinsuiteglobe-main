import { COUNTRY_LOCALIZATIONS } from '@/data/countryLocalizations';

/**
 * Turn whatever an organisation or pay stub stores as its country ("NG", "ng",
 * "Nigeria", or an object with code/name) into an ISO code, or the fallback.
 */
export function resolveCountryCode(value: unknown, fallback = 'CA'): string {
  if (!value) return fallback;
  if (typeof value === 'object') {
    const v = value as { code?: unknown; name?: unknown };
    return resolveCountryCode(v.code, '') || resolveCountryCode(v.name, fallback);
  }
  if (typeof value !== 'string') return fallback;
  const s = value.trim();
  const upper = s.toUpperCase();
  if (COUNTRY_LOCALIZATIONS[upper]) return upper;
  const byName = Object.values(COUNTRY_LOCALIZATIONS).find((c) => c.name.toLowerCase() === s.toLowerCase());
  return byName?.code ?? fallback;
}

/** First resolvable country among several candidates. */
export function firstCountryCode(candidates: unknown[], fallback = 'CA'): string {
  for (const c of candidates) {
    const code = resolveCountryCode(c, '');
    if (code) return code;
  }
  return fallback;
}
