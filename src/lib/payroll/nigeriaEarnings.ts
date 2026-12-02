/**
 * Nigerian pay structure.
 *
 * Standard (regular) monthly earnings are made up of:
 *   Basic pay
 *   Housing allowance           50% of basic
 *   Transport allowance         30% of basic
 *   Utility / other allowance   20% of basic
 * so regular pay = 2 × basic, and basic is half of regular pay.
 *
 * Ad hoc earnings — incentive, overtime and bonus — are each entered as a
 * percentage of basic pay or a fixed amount.
 *
 * Pension (Pension Reform Act 2014, s.4 and s.120): 8% employee + 10% employer
 * of monthly emoluments, which may not be less than basic + housing +
 * transport. Utility allowance and ad hoc pay are outside that minimum base.
 */

export const NG_HOUSING_RATE = 0.5;
export const NG_TRANSPORT_RATE = 0.3;
export const NG_UTILITY_RATE = 0.2;
/** Regular pay ÷ basic pay under the standard structure. */
export const NG_REGULAR_MULTIPLE = 1 + NG_HOUSING_RATE + NG_TRANSPORT_RATE + NG_UTILITY_RATE; // 2.0

export interface NigeriaRegularBreakdown {
  basic: number;
  housing: number;
  transport: number;
  utility: number;
  /** basic + housing + transport */
  pensionable: number;
  total: number;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Split one period's regular pay into the standard components. */
export function splitNigeriaRegular(regular: number): NigeriaRegularBreakdown {
  const basic = regular / NG_REGULAR_MULTIPLE;
  const housing = basic * NG_HOUSING_RATE;
  const transport = basic * NG_TRANSPORT_RATE;
  // Utility takes the rounding remainder so the parts always add up to the total.
  const utility = regular - r2(basic) - r2(housing) - r2(transport);
  return {
    basic: r2(basic),
    housing: r2(housing),
    transport: r2(transport),
    utility: r2(utility),
    pensionable: r2(basic + housing + transport),
    total: r2(regular),
  };
}

/** Regular pay for a given basic pay under the standard structure. */
export function regularFromBasic(basic: number): number {
  return basic * NG_REGULAR_MULTIPLE;
}

export type AdHocMode = "percent" | "amount";

export interface AdHocInput {
  mode: AdHocMode;
  /** Percent of basic (e.g. 10 for 10%) or an amount in naira. */
  value: number;
}

export const NO_AD_HOC: AdHocInput = { mode: "amount", value: 0 };

/** Resolve an incentive/overtime/bonus entry to naira for the period. */
export function resolveAdHoc(input: AdHocInput | undefined, periodBasic: number): number {
  if (!input || !Number.isFinite(input.value) || input.value <= 0) return 0;
  return r2(input.mode === "percent" ? (periodBasic * input.value) / 100 : input.value);
}

/**
 * How the employee's salary on file is read:
 *  - "package" (default): annual salary is the total regular pay; basic is half of it.
 *  - "basic": annual salary is basic pay; regular pay is basic × 2.
 */
export type NigeriaSalaryBasis = "package" | "basic";

export function periodRegularPay(annualSalary: number, periodsPerYear: number, basis: NigeriaSalaryBasis = "package"): number {
  const perPeriod = annualSalary / periodsPerYear;
  return basis === "basic" ? regularFromBasic(perPeriod) : perPeriod;
}
