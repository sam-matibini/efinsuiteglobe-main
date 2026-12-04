import { describe, it, expect } from 'vitest';
import { generateInvoicePdfDoc } from '@/lib/generateInvoicePdf';

// 1×1 transparent PNG
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const invoice = {
  invoiceNumber: 'INV-0001',
  invoiceDate: '2026-11-30',
  dueDate: '2026-11-30',
  status: 'issued',
  customerName: 'Avancee Pinnacle Ltd.',
  organizationName: 'Earthweb Security and Intelligence Network Limited',
  organizationCountry: 'NG',
  currency: 'NGN',
  locale: 'en-NG',
  gstHstNumber: '12345678-0001',
  gstHstRate: 13,
  lines: [
    { description: 'HR Outsourcing Services', quantity: 2, unitPrice: 70_000, amount: 140_000, taxRate: 7.5, taxAmount: 10_500 },
    { description: 'Pension recovery', quantity: 10, unitPrice: 140_000, amount: 14_000, taxRate: 7.5, taxAmount: 1_050, unit: 'percent' },
  ],
  subtotal: 154_000,
  taxAmount: 11_550,
  total: 165_550,
  amountPaid: 0,
  balanceDue: 165_550,
};

const pdfText = (doc: { output: () => string }) => doc.output();

describe('generateInvoicePdf localization', () => {
  it('prints VAT (7.5%), TIN and percentage quantities for Nigeria', async () => {
    const doc = await generateInvoicePdfDoc(invoice);
    const text = pdfText(doc as never);
    expect(text).toContain('VAT \\(7.5%\\)');
    expect(text).not.toContain('GST/HST');
    expect(text).toContain('TIN: 12345678-0001');
    expect(text).toContain('10%');
  });

  it('stamps a transparent logo watermark when enabled', async () => {
    const doc = await generateInvoicePdfDoc({ ...invoice, logoWatermark: { logoUrl: PNG, opacity: 10, size: 70 } });
    const text = pdfText(doc as never);
    expect(text).toMatch(/\/ca 0\.1/);
    expect(text).toMatch(/\/Subtype \/Image/);
  });
});
