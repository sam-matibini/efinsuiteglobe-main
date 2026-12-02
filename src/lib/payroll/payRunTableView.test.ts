import { describe, expect, it } from 'vitest';
import { departmentsOf, filterAndSortRows, nextSort, type PayRunViewRow } from './payRunTableView';

const rows: PayRunViewRow[] = [
  { id: '1', name: 'Zainab Abdulazeez', number: 'EMP0056', department: 'Security', selected: true, values: { gross: 40_000 }, flags: {} },
  { id: '2', name: 'BABATUNDE ABOLAJI', number: 'EMP0150', department: 'Admin', selected: true, values: { gross: 75_000 }, flags: { hasAdvances: true } },
  { id: '3', name: 'Opeyemi Adebayo', number: 'EMP0111', department: null, selected: false, values: { gross: 0 }, flags: { zeroPay: true } },
  { id: '4', name: 'Pelumi Adebayo', number: 'EMP0016', department: 'Security', selected: true, values: { gross: 37_500 }, flags: { hasAdjustments: true } },
];
const ids = (r: PayRunViewRow[]) => r.map((x) => x.id);

describe('pay run inputs: search, filter, sort', () => {
  it('searches name, number and department, case-insensitive, every word', () => {
    expect(ids(filterAndSortRows(rows, { search: 'adebayo' }))).toEqual(['3', '4']);
    expect(ids(filterAndSortRows(rows, { search: 'emp0150' }))).toEqual(['2']);
    expect(ids(filterAndSortRows(rows, { search: 'pelumi security' }))).toEqual(['4']);
    expect(ids(filterAndSortRows(rows, { search: 'babatunde' }))).toEqual(['2']);
  });

  it('filters by selection, pay status and department', () => {
    expect(ids(filterAndSortRows(rows, { selection: 'unselected' }))).toEqual(['3']);
    expect(ids(filterAndSortRows(rows, { pay: 'zero_pay' }))).toEqual(['3']);
    expect(ids(filterAndSortRows(rows, { pay: 'has_advances' }))).toEqual(['2']);
    expect(ids(filterAndSortRows(rows, { pay: 'has_adjustments' }))).toEqual(['4']);
    expect(ids(filterAndSortRows(rows, { department: 'Security' }))).toEqual(['1', '4']);
    expect(ids(filterAndSortRows(rows, { department: '__none' }))).toEqual(['3']);
    expect(departmentsOf(rows)).toEqual(['Admin', 'Security']);
  });

  it('sorts by name, number or amount; header clicks cycle', () => {
    expect(ids(filterAndSortRows(rows, { sort: { key: 'name', direction: 'asc' } }))).toEqual(['2', '3', '4', '1']);
    expect(ids(filterAndSortRows(rows, { sort: { key: 'number', direction: 'asc' } }))).toEqual(['4', '1', '3', '2']);
    expect(ids(filterAndSortRows(rows, { sort: { key: 'gross', direction: 'desc' } }))).toEqual(['2', '1', '4', '3']);
    let s = nextSort(null, 'gross', true);
    expect(s).toEqual({ key: 'gross', direction: 'desc' });
    s = nextSort(s, 'gross', true);
    expect(s).toEqual({ key: 'gross', direction: 'asc' });
    expect(nextSort(s, 'gross', true)).toBeNull();
    expect(nextSort(null, 'name', false)).toEqual({ key: 'name', direction: 'asc' });
  });
});
