/**
 * Units of measure for products, services and document lines.
 *
 * The "percent" unit lets a line be charged as a percentage of a base amount,
 * e.g. a 10% commission earned on security services, or pension recovery
 * claimed as a percentage of the services billed. On a percentage line the
 * Qty column holds the percentage and the Rate column holds the base amount:
 *
 *   amount = base amount × percentage / 100
 *
 * The unit is the same in every localized country.
 */

export const PERCENT_UNIT = 'percent';

export interface UnitOfMeasureOption {
  value: string;
  label: string;
}

export const UNIT_OF_MEASURE_OPTIONS: UnitOfMeasureOption[] = [
  { value: 'each', label: 'Each' },
  { value: 'hour', label: 'Hour' },
  { value: 'day', label: 'Day' },
  { value: 'kg', label: 'Kilogram' },
  { value: 'lb', label: 'Pound' },
  { value: 'unit', label: 'Unit' },
  { value: 'box', label: 'Box' },
  { value: 'case', label: 'Case' },
  { value: PERCENT_UNIT, label: 'Percentage (%)' },
];

/** True for the percentage unit, however it was stored ("percent", "%", "Percentage (%)"). */
export function isPercentUnit(unit?: string | null): boolean {
  if (!unit) return false;
  const u = unit.trim().toLowerCase();
  return u === PERCENT_UNIT || u === '%' || u === 'percentage' || u === 'percentage (%)' || u === 'pct';
}

/** Normalise a stored/imported unit to one of the option values (unknown units pass through). */
export function normalizeUnitOfMeasure(unit?: string | null): string {
  if (!unit) return 'each';
  if (isPercentUnit(unit)) return PERCENT_UNIT;
  const u = unit.trim().toLowerCase();
  const match = UNIT_OF_MEASURE_OPTIONS.find((o) => o.value === u || o.label.toLowerCase() === u);
  return match ? match.value : u;
}

/** Line amount before tax: qty × price, or price × qty% for percentage lines. */
export function lineBaseAmount(quantity: unknown, unitPrice: unknown, unit?: string | null): number {
  const q = Number(quantity) || 0;
  const p = Number(unitPrice) || 0;
  return isPercentUnit(unit) ? (q * p) / 100 : q * p;
}

/** How the Qty column shows a line's quantity ("10%" for percentage lines). */
export function formatLineQuantity(quantity: unknown, unit?: string | null): string {
  const q = Number(quantity) || 0;
  const text = Number.isInteger(q) ? String(q) : String(Number(q.toFixed(4)));
  return isPercentUnit(unit) ? `${text}%` : text;
}
