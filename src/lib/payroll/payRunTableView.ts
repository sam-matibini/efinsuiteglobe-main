/**
 * Search, filter and sort for the Pay Run Inputs table. Pure, so the same
 * rules apply to the Nigerian and the hours-based tables and can be tested.
 */

export type SortDirection = 'asc' | 'desc';
export interface SortState<K extends string = string> {
  key: K;
  direction: SortDirection;
}

export type SelectionFilter = 'all' | 'selected' | 'unselected';
export type PayFilter = 'all' | 'zero_pay' | 'with_pay' | 'has_advances' | 'has_adjustments' | 'has_timesheet' | 'no_timesheet';

/** What the toolbar and headers control. */
export interface PayRunViewState {
  search: string;
  selection: SelectionFilter;
  pay: PayFilter;
  department: string;
  sort: SortState | null;
}

export const DEFAULT_VIEW: PayRunViewState = { search: '', selection: 'all', pay: 'all', department: 'all', sort: null };

export interface PayRunViewRow {
  id: string;
  name: string;
  number: string;
  department?: string | null;
  selected: boolean;
  /** Numeric columns available for sorting (basic, gross, net, …). */
  values: Record<string, number>;
  flags?: Partial<Record<'zeroPay' | 'hasAdvances' | 'hasAdjustments' | 'hasTimesheet', boolean>>;
}

export interface PayRunViewOptions {
  search?: string;
  selection?: SelectionFilter;
  pay?: PayFilter;
  department?: string; // 'all' or a department name
  sort?: SortState | null;
}

const norm = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Every word of the search must appear in the name, employee number or department. */
export function matchesSearch(row: PayRunViewRow, search: string): boolean {
  const words = norm(search).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(`${row.name} ${row.number} ${row.department ?? ''}`);
  return words.every((w) => hay.includes(w));
}

function matchesPay(row: PayRunViewRow, pay: PayFilter): boolean {
  const f = row.flags ?? {};
  switch (pay) {
    case 'zero_pay': return !!f.zeroPay;
    case 'with_pay': return !f.zeroPay;
    case 'has_advances': return !!f.hasAdvances;
    case 'has_adjustments': return !!f.hasAdjustments;
    case 'has_timesheet': return !!f.hasTimesheet;
    case 'no_timesheet': return !f.hasTimesheet;
    default: return true;
  }
}

export function filterAndSortRows<T extends PayRunViewRow>(rows: T[], o: PayRunViewOptions): T[] {
  const out = rows.filter((r) =>
    matchesSearch(r, o.search ?? '')
    && (o.selection === 'selected' ? r.selected : o.selection === 'unselected' ? !r.selected : true)
    && matchesPay(r, o.pay ?? 'all')
    && (!o.department || o.department === 'all' || (r.department || '') === (o.department === '__none' ? '' : o.department)),
  );
  const s = o.sort;
  if (!s) return out;
  const dir = s.direction === 'asc' ? 1 : -1;
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  return [...out].sort((a, b) => {
    let c: number;
    if (s.key === 'name') c = collator.compare(a.name, b.name);
    else if (s.key === 'number') c = collator.compare(a.number, b.number);
    else if (s.key === 'department') c = collator.compare(a.department || '', b.department || '');
    else c = (a.values[s.key] ?? 0) - (b.values[s.key] ?? 0);
    return c * dir || collator.compare(a.name, b.name);
  });
}

/** Header click: new column sorts ascending (numbers descending), same column flips. */
export function nextSort(current: SortState | null, key: string, numeric: boolean): SortState | null {
  if (!current || current.key !== key) return { key, direction: numeric ? 'desc' : 'asc' };
  const first: SortDirection = numeric ? 'desc' : 'asc';
  // first → opposite → off
  return current.direction === first ? { key, direction: first === 'asc' ? 'desc' : 'asc' } : null;
}

export function departmentsOf(rows: PayRunViewRow[]): string[] {
  return [...new Set(rows.map((r) => (r.department || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}
