-- Payroll advances: money paid to employees between pay runs (e.g. weekly overtime
-- advances paid gross, salary advances), brought into the next pay run so tax and
-- pension are calculated and the amount already paid is deducted from net pay.

-- 1. Advances register --------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  -- overtime:      overtime paid in advance (earnings; taxed in the pay run)
  -- other_earning: bonus / allowance / incentive paid in advance (earnings; taxed)
  -- salary:        advance against regular salary (not extra income; recovered only)
  advance_type text NOT NULL CHECK (advance_type IN ('overtime', 'other_earning', 'salary')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  paid_date date NOT NULL,
  reference text,
  description text,
  journal_entry_id uuid,
  cancelled_at timestamptz,
  cancelled_reason text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payroll_advances_org_employee_idx ON public.payroll_advances (organization_id, employee_id, paid_date);

ALTER TABLE public.payroll_advances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payroll_advances_org_members" ON public.payroll_advances;
CREATE POLICY "payroll_advances_org_members"
ON public.payroll_advances FOR ALL TO authenticated
USING (public.is_org_member(auth.uid(), organization_id))
WITH CHECK (public.is_org_member(auth.uid(), organization_id));

-- 2. Recoveries: which pay run brought each advance in --------------------------
-- Cascades from pay stubs and pay runs, so deleting or re-processing a pay run
-- releases its advances automatically.
CREATE TABLE IF NOT EXISTS public.payroll_advance_recoveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  advance_id uuid NOT NULL REFERENCES public.payroll_advances(id) ON DELETE CASCADE,
  pay_run_id uuid NOT NULL REFERENCES public.pay_runs(id) ON DELETE CASCADE,
  pay_stub_id uuid REFERENCES public.pay_stubs(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  -- Amount deducted from net pay in this run (may be less than the advance if net pay ran out).
  amount_recovered numeric(14, 2) NOT NULL DEFAULT 0 CHECK (amount_recovered >= 0),
  -- True when this run added the advance to gross earnings (earnings advances, once only).
  earnings_included boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (advance_id, pay_run_id)
);

CREATE INDEX IF NOT EXISTS payroll_advance_recoveries_run_idx ON public.payroll_advance_recoveries (pay_run_id);

ALTER TABLE public.payroll_advance_recoveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payroll_advance_recoveries_org_members" ON public.payroll_advance_recoveries;
CREATE POLICY "payroll_advance_recoveries_org_members"
ON public.payroll_advance_recoveries FOR ALL TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.payroll_advances a
    WHERE a.id = payroll_advance_recoveries.advance_id
      AND public.is_org_member(auth.uid(), a.organization_id)
  )
)
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.payroll_advances a
    WHERE a.id = payroll_advance_recoveries.advance_id
      AND public.is_org_member(auth.uid(), a.organization_id)
  )
);

-- 3. Pay slip columns -----------------------------------------------------------
ALTER TABLE public.pay_stubs
  ADD COLUMN IF NOT EXISTS advance_overtime numeric(14, 2) NOT NULL DEFAULT 0,        -- included in overtime_earnings
  ADD COLUMN IF NOT EXISTS advance_other_earnings numeric(14, 2) NOT NULL DEFAULT 0,  -- included in other_earnings
  ADD COLUMN IF NOT EXISTS advance_recovery numeric(14, 2) NOT NULL DEFAULT 0,        -- included in total_deductions
  ADD COLUMN IF NOT EXISTS advance_details jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.pay_stubs.advance_overtime IS 'Overtime paid in advance during the period, included in overtime_earnings and taxed in this run.';
COMMENT ON COLUMN public.pay_stubs.advance_other_earnings IS 'Other earnings (bonus/allowance) paid in advance, included in other_earnings.';
COMMENT ON COLUMN public.pay_stubs.advance_recovery IS 'Advances already paid to the employee, deducted from net pay (included in total_deductions).';

-- 4. Company payroll policy -----------------------------------------------------
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS payroll_policy jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.organizations.payroll_policy IS
  'Company payroll rules. overtime_advance_pensionable (bool): overtime advances count towards pensionable emoluments (PRA 2014 allows employers to define emoluments above basic + housing + transport).';

-- Earthweb Security and Intelligence Network Limited deducts pension on overtime advances.
UPDATE public.organizations
SET payroll_policy = payroll_policy || '{"overtime_advance_pensionable": true}'::jsonb
WHERE coalesce(legal_name, name) ILIKE 'Earthweb Security%Intelligence Network%'
   OR name ILIKE 'Earthweb Security%Intelligence Network%';
