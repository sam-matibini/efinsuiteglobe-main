-- Pay structure (% of basic), ad hoc earnings and other payroll deductions.
--
-- 1. pay_stubs keep the detail behind their totals so payslips can itemise them:
--      earnings_breakdown  regular pay split over the structure
--                          [{key, label, pct_of_basic, pensionable, amount}]
--      ad_hoc_earnings     one-off taxable earnings (inside other_earnings)
--                          [{label, amount, pensionable}]
--      deduction_details   deductions taken from net pay (inside other_deductions)
--                          [{type, label, amount, recurring}]
--    type is one of salary_advance, overtime, loan, cooperative, union_dues, fine, other.
-- 2. Earthweb Security and Intelligence Network Limited's structure is stored as the
--    company default: basic 100%, housing 50%, transport 30%, utility/other 20% of basic.

ALTER TABLE public.pay_stubs
  ADD COLUMN IF NOT EXISTS earnings_breakdown jsonb,
  ADD COLUMN IF NOT EXISTS ad_hoc_earnings jsonb,
  ADD COLUMN IF NOT EXISTS deduction_details jsonb;

COMMENT ON COLUMN public.pay_stubs.earnings_breakdown IS
  'Regular pay split over the pay structure: [{key, label, pct_of_basic, pensionable, amount}].';
COMMENT ON COLUMN public.pay_stubs.ad_hoc_earnings IS
  'One-off taxable earnings on this run, included in other_earnings: [{label, amount, pensionable}].';
COMMENT ON COLUMN public.pay_stubs.deduction_details IS
  'Deductions taken from net pay, included in other_deductions: [{type, label, amount, recurring}].';

COMMENT ON COLUMN public.organizations.payroll_policy IS
  'Company payroll rules. overtime_advance_pensionable (bool): overtime advances count towards pensionable emoluments. pay_structure ({earnings: [{key, label, pctOfBasic, pensionable}]}): default earnings structure as % of basic pay; basic, housing and transport are always pensionable (PRA 2014 s.4).';

COMMENT ON COLUMN public.employees.compensation_structure IS
  'Employee pay structure. basis "pct_of_basic": {overrideEarnings, earnings: [{key, label, pctOfBasic, pensionable}], deductions: [{key, type, label, mode: amount|percent, value, active}]}. Recurring deductions are taken every pay period after PAYE and pension.';

UPDATE public.organizations
SET payroll_policy = payroll_policy || jsonb_build_object(
  'pay_structure', jsonb_build_object('earnings', jsonb_build_array(
    jsonb_build_object('key', 'basic',     'label', 'Basic Salary',            'pctOfBasic', 100, 'pensionable', true),
    jsonb_build_object('key', 'housing',   'label', 'Housing Allowance',       'pctOfBasic', 50,  'pensionable', true),
    jsonb_build_object('key', 'transport', 'label', 'Transport Allowance',     'pctOfBasic', 30,  'pensionable', true),
    jsonb_build_object('key', 'utility',   'label', 'Utility/Other Allowance', 'pctOfBasic', 20,  'pensionable', false)
  ))
)
WHERE coalesce(legal_name, name) ILIKE 'Earthweb Security%Intelligence Network%'
   OR name ILIKE 'Earthweb Security%Intelligence Network%';
