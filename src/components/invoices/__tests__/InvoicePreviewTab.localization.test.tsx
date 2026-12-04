import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('jsbarcode', () => ({ default: vi.fn() }));

import { InvoicePreviewTab } from '../InvoicePreviewTab';

const baseProps = {
  invoiceNumber: 'INV-0001',
  invoiceDate: '2026-11-30',
  dueDate: '2026-11-30',
  customerName: 'Avancee Pinnacle Ltd.',
  currency: 'NGN',
  locale: 'en-NG',
  hideSignatureControls: true,
};

describe('InvoicePreviewTab localization', () => {
  it('shows VAT (not GST/HST) for a Nigerian organization and prices percentage lines', () => {
    render(
      <InvoicePreviewTab
        {...baseProps}
        countryCode="NG"
        gstHstNumber="12345678-0001"
        lines={[
          { description: 'Security Services', quantity: 2, unit_price: 700_000, tax_rate: 7.5 },
          { description: 'Commission', quantity: 10, unit_price: 1_400_000, tax_rate: 7.5, unit_of_measure: 'percent' },
        ]}
      />
    );
    expect(screen.queryByText(/GST\/HST/)).toBeNull();
    expect(screen.getByText('VAT (7.5%):')).toBeTruthy();
    expect(screen.getByText(/TIN: 12345678-0001/)).toBeTruthy();
    expect(screen.getByText('10%')).toBeTruthy();
    // subtotal 1,400,000 + 140,000 = 1,540,000; VAT 7.5% = 115,500
    const text = document.body.textContent || '';
    expect(text).toMatch(/1,540,000\.00/);
    expect(text).toMatch(/115,500\.00/);
  });

  it('renders the logo watermark behind the content', () => {
    render(
      <InvoicePreviewTab
        {...baseProps}
        countryCode="NG"
        lines={[{ description: 'X', quantity: 1, unit_price: 1 }]}
        logoWatermark={{ logoUrl: 'https://x/logo.png', opacity: 10, size: 70 }}
      />
    );
    const wm = screen.getByTestId('invoice-logo-watermark');
    const img = wm.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://x/logo.png');
    expect(img.style.opacity).toBe('0.1');
    expect(img.style.width).toBe('70%');
  });

  it('keeps GST/HST wording for Canada', () => {
    render(
      <InvoicePreviewTab
        {...baseProps}
        currency="CAD"
        locale="en-CA"
        countryCode="CA"
        gstHstNumber="123456789RT0001"
        lines={[{ description: 'X', quantity: 1, unit_price: 100, tax_rate: 13 }]}
      />
    );
    expect(screen.getByText(/GST\/HST#: 123456789RT0001/)).toBeTruthy();
  });
});
