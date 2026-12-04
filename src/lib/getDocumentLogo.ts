/**
 * Centralized Document Logo Resolver
 * Resolves the correct logo URL for any document type based on organization settings.
 */

import type { Organization } from '@/hooks/useOrganization';

export type DocumentType = 'invoice' | 'receipt' | 'payroll' | 'statement';

/**
 * Resolves the logo URL for a given document type.
 * 
 * Resolution order:
 * 1. Check document-specific toggle — if false, return null (no logo)
 * 2. Check document-specific override URL — if set, return it
 * 3. Fall back to the primary organization logo_url
 */
export function getDocumentLogoUrl(
  organization: Organization | null | undefined,
  documentType: DocumentType
): string | null {
  if (!organization) return null;

  switch (documentType) {
    case 'invoice': {
      if (organization.invoice_show_logo === false) return null;
      return organization.invoice_logo_url || organization.logo_url || null;
    }
    case 'receipt': {
      if (organization.receipt_show_logo === false) return null;
      return organization.receipt_logo_url || organization.logo_url || null;
    }
    case 'payroll': {
      if (organization.payroll_show_logo === false) return null;
      return organization.payroll_logo_url || organization.logo_url || null;
    }
    case 'statement': {
      if (organization.statement_show_logo === false) return null;
      return organization.statement_logo_url || organization.logo_url || null;
    }
    default:
      return organization.logo_url || null;
  }
}

export interface InvoiceLogoWatermark {
  logoUrl: string;
  /** 2–30, percent opacity. */
  opacity: number;
  /** 30–100, watermark width as a percent of the page width. */
  size: number;
}

/**
 * The company-logo watermark for invoices, or null when it's switched off or
 * there is no logo. It works independently of the "Show Logo" header toggle.
 */
export function getInvoiceLogoWatermark(
  organization: Organization | null | undefined
): InvoiceLogoWatermark | null {
  if (!organization) return null;
  const org = organization as unknown as Record<string, unknown>;
  if (org.invoice_logo_watermark !== true) return null;
  const logoUrl = (org.invoice_logo_url as string) || organization.logo_url || null;
  if (!logoUrl) return null;
  const clamp = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    logoUrl,
    opacity: clamp(org.invoice_watermark_opacity, 2, 30, 8),
    size: clamp(org.invoice_watermark_size, 30, 100, 70),
  };
}
