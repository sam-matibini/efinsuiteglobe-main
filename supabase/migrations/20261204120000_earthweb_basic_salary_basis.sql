-- Earthweb Security and Intelligence Network Limited records each employee's ANNUAL BASIC
-- pay as annual_salary (e.g. ₦480,000 → ₦40,000 basic a month). Payroll was reading it as
-- total regular pay (basic + housing + transport + utility) and halving it to get basic.
--
-- 1. Company default: payroll_policy.salary_basis = 'basic'.
-- 2. Earthweb employees: statutory_profile.salary_basis = 'basic'. The employee screen had
--    been saving the old default ('package') for anyone edited, so it is reset here.
--
-- Regular pay is then basic × 2.0 (housing 50%, transport 30%, utility/other 20% of basic).
-- Draft or approved pay runs must be re-processed to pick this up; paid runs are unchanged.

UPDATE public.organizations
SET payroll_policy = coalesce(payroll_policy, '{}'::jsonb) || '{"salary_basis": "basic"}'::jsonb
WHERE coalesce(legal_name, name) ILIKE 'Earthweb Security%Intelligence Network%'
   OR name ILIKE 'Earthweb Security%Intelligence Network%';

UPDATE public.employees e
SET statutory_profile = coalesce(e.statutory_profile, '{}'::jsonb) || '{"salary_basis": "basic"}'::jsonb
FROM public.organizations o
WHERE e.organization_id = o.id
  AND (coalesce(o.legal_name, o.name) ILIKE 'Earthweb Security%Intelligence Network%'
       OR o.name ILIKE 'Earthweb Security%Intelligence Network%');

COMMENT ON COLUMN public.organizations.payroll_policy IS
  'Company payroll rules. overtime_advance_pensionable (bool). pay_structure ({earnings: [{key, label, pctOfBasic, pensionable}]}): default earnings as % of basic; basic, housing and transport always pensionable (PRA 2014 s.4). salary_basis ("basic" | "package"): how employees.annual_salary is read when the employee has no salary_basis of their own — "basic" = annual basic pay, "package" = total regular pay.';
