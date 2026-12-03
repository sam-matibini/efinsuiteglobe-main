import { describe, expect, it } from 'vitest';
import { countryForCurrency, customerCountryCode, customerJurisdictionCode, customerLocale } from './customerLocale';
import { COUNTRY_LOCALIZATIONS } from '@/data/countryLocalizations';

describe('customer country, state and currency from settings', () => {
  it('reads stored codes or names; blank uses the company country', () => {
    expect(customerCountryCode('NG')).toBe('NG');
    expect(customerCountryCode('Nigeria')).toBe('NG');
    expect(customerCountryCode('', 'Nigeria')).toBe('NG');
    expect(customerCountryCode(null, 'NG')).toBe('NG');
    expect(customerCountryCode(null, null)).toBe('CA');
  });

  it('Nigeria: states, labels and naira', () => {
    const ng = customerLocale('NG');
    expect(ng.currency).toBe('NGN');
    expect(ng.jurisdictionLabel).toBe('State');
    expect(ng.jurisdictions.some((j) => j.name === 'Lagos')).toBe(true);
    expect(customerJurisdictionCode('Lagos', 'NG')).toBe(ng.jurisdictions.find((j) => j.name === 'Lagos')!.code);
    expect(customerJurisdictionCode('Somewhere', 'NG')).toBe('Somewhere');
  });

  it('every country in settings has a currency', () => {
    for (const c of Object.values(COUNTRY_LOCALIZATIONS)) expect(customerLocale(c.code).currency).toMatch(/^[A-Z]{3}$/);
    expect(Object.keys(COUNTRY_LOCALIZATIONS).length).toBeGreaterThan(60);
  });

  it('spots a currency that belongs to another country', () => {
    expect(countryForCurrency('NGN', 'US')).toEqual({ code: 'NG', name: 'Nigeria' });
    expect(countryForCurrency('NGN', 'NG')).toBeNull();
    expect(countryForCurrency('EUR', 'US')).toBeNull();
  });
});
