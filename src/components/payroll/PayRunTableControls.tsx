/**
 * Toolbar (search + filters) and sortable column headers for Pay Run Inputs.
 */
import { ArrowDown, ArrowUp, ArrowUpDown, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TableHead } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { DEFAULT_VIEW, nextSort, type PayFilter, type PayRunViewState, type SelectionFilter, type SortState } from '@/lib/payroll/payRunTableView';

const PAY_FILTER_LABELS: Record<PayFilter, string> = {
  all: 'All pay',
  with_pay: 'With pay',
  zero_pay: 'Zero pay (₦0 / no salary)',
  has_advances: 'With advances',
  has_adjustments: 'With other earnings / deductions',
  has_timesheet: 'Approved timesheet',
  no_timesheet: 'Manual (no timesheet)',
};

interface ToolbarProps {
  value: PayRunViewState;
  onChange: (v: PayRunViewState) => void;
  shown: number;
  total: number;
  departments: string[];
  payFilters: PayFilter[];
}

export function PayRunTableToolbar({ value, onChange, shown, total, departments, payFilters }: ToolbarProps) {
  const set = (p: Partial<PayRunViewState>) => onChange({ ...value, ...p });
  const active = value.search || value.selection !== 'all' || value.pay !== 'all' || value.department !== 'all' || value.sort;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
      <div className="relative w-full max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={value.search}
          onChange={(e) => set({ search: e.target.value })}
          placeholder="Search name, employee no. or department"
          className="h-8 pl-8 pr-7"
          aria-label="Search employees"
        />
        {value.search && (
          <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => set({ search: '' })} aria-label="Clear search">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <Select value={value.selection} onValueChange={(v) => set({ selection: v as SelectionFilter })}>
        <SelectTrigger className="h-8 w-[150px] text-xs" aria-label="Filter by selection"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All employees</SelectItem>
          <SelectItem value="selected">Included in run</SelectItem>
          <SelectItem value="unselected">Excluded from run</SelectItem>
        </SelectContent>
      </Select>
      <Select value={value.pay} onValueChange={(v) => set({ pay: v as PayFilter })}>
        <SelectTrigger className="h-8 w-[200px] text-xs" aria-label="Filter by pay"><SelectValue /></SelectTrigger>
        <SelectContent>
          {(['all', ...payFilters] as PayFilter[]).map((f) => <SelectItem key={f} value={f}>{PAY_FILTER_LABELS[f]}</SelectItem>)}
        </SelectContent>
      </Select>
      {departments.length > 0 && (
        <Select value={value.department} onValueChange={(v) => set({ department: v })}>
          <SelectTrigger className="h-8 w-[170px] text-xs" aria-label="Filter by department"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All departments</SelectItem>
            {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            <SelectItem value="__none">No department</SelectItem>
          </SelectContent>
        </Select>
      )}
      {active && (
        <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs" onClick={() => onChange(DEFAULT_VIEW)}>
          <X className="h-3.5 w-3.5" /> Clear
        </Button>
      )}
      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
        {shown === total ? `${total} employees` : `Showing ${shown} of ${total}`}
      </span>
    </div>
  );
}

interface SortableHeadProps {
  label: React.ReactNode;
  sortKey: string;
  numeric?: boolean;
  sort: SortState | null;
  onSort: (s: SortState | null) => void;
  className?: string;
}

export function SortableHead({ label, sortKey, numeric = false, sort, onSort, className }: SortableHeadProps) {
  const activeDir = sort?.key === sortKey ? sort.direction : null;
  const Icon = activeDir === 'asc' ? ArrowUp : activeDir === 'desc' ? ArrowDown : ArrowUpDown;
  return (
    <TableHead className={className} aria-sort={activeDir === 'asc' ? 'ascending' : activeDir === 'desc' ? 'descending' : 'none'}>
      <button
        type="button"
        onClick={() => onSort(nextSort(sort, sortKey, numeric))}
        className={cn(
          'inline-flex items-center gap-1 hover:text-foreground',
          numeric && 'text-right',
          activeDir && 'text-foreground font-semibold',
        )}
        title="Sort"
      >
        <span>{label}</span>
        <Icon className={cn('h-3 w-3 shrink-0', !activeDir && 'opacity-40')} />
      </button>
    </TableHead>
  );
}
