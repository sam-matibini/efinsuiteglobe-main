import { describe, it, expect } from 'vitest';
import {
  formatLineQuantity,
  isPercentUnit,
  lineBaseAmount,
  normalizeUnitOfMeasure,
  UNIT_OF_MEASURE_OPTIONS,
} from '@/lib/lineUnits';
import { getSalesTaxLabels, taxLabelWithRate } from '@/lib/salesTaxLabels';
import { getInvoiceLogoWatermark } from '@/lib/getDocumentLogo';
import { watermarkPlacement, imageFormatFromDataUrl } from '@/lib/print/logoWatermark';
import type { Organization } from '@/hooks/useOrganization';

describe('percentage unit of measure', () => {
  it('is offered as a unit option', () => {
    expect(UNIT_OF_MEASURE_OPTIONS.find((o) => o.value === 'percent')?.label).toBe('Percentage (%)');
  });

  it('recognises the stored and imported spellings', () => {
    for (const u of ['percent', '%', 'Percentage', 'Percentage (%)', ' PERCENT ']) {
      expect(isPercentUnit(u)).toBe(true);
    }
    expect(isPercentUnit('each')).toBe(false);
    expect(isPercentUnit(null)).toBe(false);
    expect(normalizeUnitOfMeasure('%')).toBe('percent');
    expect(normalizeUnitOfMeasure('Each')).toBe('each');
    expect(normalizeUnitOfMeasure(undefined)).toBe('each');
  });

  it('charges a percentage of the base amount', () => {
    // 10% commission on NGN 1,400,000 of security services
    expect(lineBaseAmount(10, 1_400_000, 'percent')).toBe(140_000);
    // pension recovery at 7.5% on NGN 140,000
    expect(lineBaseAmount(7.5, 140_000, 'percent')).toBeCloseTo(10_500, 6);
    // ordinary lines are unchanged
    expect(lineBaseAmount(2, 70_000, 'each')).toBe(140_000);
    expect(lineBaseAmount('2', '70000', undefined)).toBe(140_000);
  });

  it('shows the quantity with a % sign on percentage lines', () => {
    expect(formatLineQuantity(10, 'percent')).toBe('10%');
    expect(formatLineQuantity(7.5, 'percent')).toBe('7.5%');
    expect(formatLineQuantity(2, 'each')).toBe('2');
  });
});

describe('sales tax labels by country', () => {
  it('uses VAT 7.5% and TIN for Nigeria', () => {
    for (const c of ['NG', 'ng', 'Nigeria']) {
      const l = getSalesTaxLabels(c);
      expect(l.isCanada).toBe(false);
      expect(l.taxLabel).toBe('VAT');
      expect(l.standardRate).toBe(7.5);
      expect(l.registrationLabel).toBe('TIN');
    }
  });

  it('uses VAT across English-speaking Africa', () => {
    for (const c of ['GH', 'KE', 'ZA', 'TZ', 'UG', 'RW', 'ZM', 'EG']) {
      expect(getSalesTaxLabels(c).taxLabel).toBe('VAT');
    }
  });

  it('keeps GST/HST for Canada and defaults to Canada when unknown', () => {
    expect(getSalesTaxLabels('CA').taxLabel).toBe('GST/HST');
    expect(getSalesTaxLabels(undefined).isCanada).toBe(true);
  });

  it('adds the rate when every taxed line shares one', () => {
    expect(taxLabelWithRate('VAT', [7.5, 7.5, 0])).toBe('VAT (7.5%)');
    expect(taxLabelWithRate('VAT', [7.5, 5])).toBe('VAT');
    expect(taxLabelWithRate('VAT', [0, undefined])).toBe('VAT');
  });
});

describe('invoice logo watermark', () => {
  const org = (extra: Record<string, unknown>) =>
    ({ id: 'o1', name: 'Earthweb', logo_url: 'https://x/logo.png', ...extra }) as unknown as Organization;

  it('is off unless switched on', () => {
    expect(getInvoiceLogoWatermark(org({}))).toBeNull();
    expect(getInvoiceLogoWatermark(null)).toBeNull();
  });

  it('uses the invoice logo, falling back to the company logo, and clamps settings', () => {
    expect(getInvoiceLogoWatermark(org({ invoice_logo_watermark: true }))).toEqual({
      logoUrl: 'https://x/logo.png',
      opacity: 8,
      size: 70,
    });
    expect(
      getInvoiceLogoWatermark(
        org({ invoice_logo_watermark: true, invoice_logo_url: 'https://x/inv.png', invoice_watermark_opacity: 90, invoice_watermark_size: 5 })
      )
    ).toEqual({ logoUrl: 'https://x/inv.png', opacity: 30, size: 30 });
  });

  it('works even when the header logo is hidden', () => {
    expect(getInvoiceLogoWatermark(org({ invoice_logo_watermark: true, invoice_show_logo: false }))?.logoUrl).toBe(
      'https://x/logo.png'
    );
  });

  it('centres the logo on the page and keeps its aspect ratio', () => {
    const p = watermarkPlacement(210, 297, 400, 400, 70);
    expect(p.w).toBeCloseTo(147);
    expect(p.h).toBeCloseTo(147);
    expect(p.x).toBeCloseTo((210 - 147) / 2);
    expect(p.y).toBeCloseTo((297 - 147) / 2);
    // a very tall logo is capped at 70% of the page height
    const tall = watermarkPlacement(210, 297, 100, 400, 100);
    expect(tall.h).toBeCloseTo(297 * 0.7);
  });

  it('detects the image format', () => {
    expect(imageFormatFromDataUrl('data:image/jpeg;base64,xx')).toBe('JPEG');
    expect(imageFormatFromDataUrl('data:image/png;base64,xx')).toBe('PNG');
  });
});
