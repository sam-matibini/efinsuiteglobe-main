-- 1. Percentage (%) unit of measure on invoice lines.
--    A line with unit_of_measure = 'percent' is charged as unit_price × quantity / 100
--    (e.g. a 10% commission or pension recovery on the value of security services).
ALTER TABLE public.invoice_lines
  ADD COLUMN IF NOT EXISTS unit_of_measure text;

-- 2. Company logo watermark on the invoice template.
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS invoice_logo_watermark boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS invoice_watermark_opacity integer NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS invoice_watermark_size integer NOT NULL DEFAULT 70;

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_invoice_watermark_opacity_check,
  ADD CONSTRAINT organizations_invoice_watermark_opacity_check
    CHECK (invoice_watermark_opacity BETWEEN 2 AND 30),
  DROP CONSTRAINT IF EXISTS organizations_invoice_watermark_size_check,
  ADD CONSTRAINT organizations_invoice_watermark_size_check
    CHECK (invoice_watermark_size BETWEEN 30 AND 100);
