/**
 * The payroll rules in force for a company: organizations.payroll_policy, with built-in
 * defaults for companies whose rules are known, so payroll is right even before (or
 * without) the database migrations that store them.
 *
 * Earthweb Security and Intelligence Network Limited:
 *   - annual_salary is ANNUAL BASIC pay (salary_basis "basic")
 *   - structure: basic 100%, housing 50%, transport 30%, utility/other 20% of basic
 *   - pension is deducted on overtime advances
 * Values stored in payroll_policy always win over these defaults.
 */

const EARTHWEB_DEFAULTS = {
  salary_basis: 'basic',
  overtime_advance_pensionable: true,
  pay_structure: {
    earnings: [
      { key: 'basic', label: 'Basic Salary', pctOfBasic: 100, pensionable: true },
      { key: 'housing', label: 'Housing Allowance', pctOfBasic: 50, pensionable: true },
      { key: 'transport', label: 'Transport Allowance', pctOfBasic: 30, pensionable: true },
      { key: 'utility', label: 'Utility/Other Allowance', pctOfBasic: 20, pensionable: false },
    ],
  },
} as const;

export interface PolicyOrg {
  name?: string | null;
  legal_name?: string | null;
  payroll_policy?: unknown;
}

export function isEarthweb(org: PolicyOrg | null | undefined): boolean {
  const names = [org?.legal_name, org?.name].filter(Boolean).join(' ');
  return /earth\s*web\s+security/i.test(names);
}

/** payroll_policy with known company defaults filled in for keys it doesn't set. */
export function effectivePayrollPolicy(org: PolicyOrg | null | undefined): Record<string, unknown> {
  const stored = (org?.payroll_policy && typeof org.payroll_policy === 'object' && !Array.isArray(org.payroll_policy)
    ? org.payroll_policy
    : {}) as Record<string, unknown>;
  if (!isEarthweb(org)) return stored;
  return { ...EARTHWEB_DEFAULTS, ...stored };
}
