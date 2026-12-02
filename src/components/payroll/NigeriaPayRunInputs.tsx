/**
 * Nigerian pay-run inputs: shows each employee's monthly structure (basic +
 * housing + transport + utility) and takes incentive, overtime and bonus as a
 * percentage of basic or a fixed amount. Estimated pension, PAYE and net pay
 * are previewed with the same calculator the pay run uses.
 */
import { useMemo, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { PayRunTableToolbar, SortableHead } from '@/components/payroll/PayRunTableControls';
import { DEFAULT_VIEW, departmentsOf, filterAndSortRows, type PayRunViewState } from '@/lib/payroll/payRunTableView';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { NO_AD_HOC, type AdHocInput, type AdHocMode } from '@/lib/payroll/nigeriaEarnings';
import type { AdvancePlan } from '@/lib/payroll/payrollAdvances';
import { PayRunAdjustmentsEditor } from '@/components/payroll/PayRunAdjustmentsEditor';
import { structureLineLabel } from '@/lib/payroll/payStructure';
import {
  nigeriaEntryAmounts,
  type AdHocField,
  type NigeriaAdHocEntry,
  type NigeriaPayRunEmployee,
  type RunDeductionInput,
  type RunEarningInput,
} from '@/lib/payroll/nigeriaPayRunAmounts';

interface Props {
  /** Advances each employee's run will include (from planAdvancesForRun). */
  advances?: Map<string, AdvancePlan>;
  overtimeAdvancePensionable?: boolean;
  employees: NigeriaPayRunEmployee[];
  entries: Record<string, NigeriaAdHocEntry>;
  payPeriodEnd: string;
  formatCurrency: (n: number) => string;
  onToggle: (employeeId: string, selected: boolean) => void;
  /** Select or clear many rows at once (the rows currently shown). */
  onToggleAll: (selected: boolean, employeeIds?: string[]) => void;
  onAdHocChange: (employeeId: string, field: AdHocField, value: AdHocInput) => void;
  /** organizations.payroll_policy (company pay structure). */
  payrollPolicy?: unknown;
  onAdjustmentsChange?: (employeeId: string, next: { extraEarnings: RunEarningInput[]; deductions: RunDeductionInput[] }) => void;
}

function AdHocCell({
  value,
  disabled,
  onChange,
  resolved,
  formatCurrency,
}: {
  value: AdHocInput;
  disabled: boolean;
  onChange: (v: AdHocInput) => void;
  resolved: number;
  formatCurrency: (n: number) => string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1">
        <Input
          type="number"
          min="0"
          step={value.mode === 'percent' ? '0.5' : '100'}
          value={value.value || ''}
          placeholder="0"
          onChange={(e) => onChange({ ...value, value: parseFloat(e.target.value) || 0 })}
          className="h-8 w-[76px] text-right"
          disabled={disabled}
        />
        <Select value={value.mode} onValueChange={(m) => onChange({ ...value, mode: m as AdHocMode })} disabled={disabled}>
          <SelectTrigger className="h-8 w-[52px] px-2 text-xs" aria-label="Amount or percent of basic">
            <span>{value.mode === 'percent' ? '%' : '₦'}</span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="amount">₦ amount</SelectItem>
            <SelectItem value="percent">% of basic</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {value.mode === 'percent' && resolved > 0 && (
        <span className="text-[11px] text-muted-foreground">= ₦{formatCurrency(resolved)}</span>
      )}
    </div>
  );
}

// Whole naira, no currency code: the column headers carry "(₦)" so the table fits.
const naira = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 });
const compact = (n: number) => naira.format(Math.round(n));

export function NigeriaPayRunInputs({ employees, entries, payPeriodEnd, onToggle, onToggleAll, onAdHocChange, advances, overtimeAdvancePensionable = false, payrollPolicy, onAdjustmentsChange }: Props) {
  const formatCurrency = compact;
  const [view, setView] = useState<PayRunViewState>(DEFAULT_VIEW);

  // Amounts for every employee once per change, so the table can sort by them.
  const rows = useMemo(() => employees.flatMap((employee) => {
    const entry = entries[employee.id];
    if (!entry) return [];
    const plan = advances?.get(employee.id);
    const amounts = nigeriaEntryAmounts(
      employee, entry, payPeriodEnd, plan ? { plan, overtimePensionable: overtimeAdvancePensionable } : undefined, payrollPolicy,
    );
    const department = (employee as { department?: string | null }).department ?? null;
    return [{
      id: employee.id,
      name: `${employee.first_name} ${employee.last_name}`,
      number: employee.employee_number || '',
      department,
      selected: entry.selected,
      values: {
        basic: amounts.parts.basic,
        regular: amounts.parts.total,
        incentive: amounts.incentive,
        overtime: amounts.overtime,
        bonus: amounts.bonus,
        adjustments: (amounts.estimate.adHocEarnings ?? []).reduce((t, e) => t + e.amount, 0) - (amounts.estimate.otherDeductionsTotal ?? 0),
        advances: amounts.advanceEarnings || amounts.recovery,
        gross: amounts.estimate.grossPay,
        pension: amounts.estimate.cppContribution,
        paye: amounts.estimate.federalTax,
        net: amounts.netAfterAdvances,
      },
      flags: {
        zeroPay: amounts.estimate.grossPay <= 0,
        hasAdvances: !!plan?.items.length,
        hasAdjustments: !!(amounts.estimate.adHocEarnings?.length || amounts.estimate.otherDeductionLines?.length),
      },
      employee,
      entry,
      plan,
      amounts,
    }];
  }), [employees, entries, advances, overtimeAdvancePensionable, payPeriodEnd, payrollPolicy]);
  const departments = useMemo(() => departmentsOf(rows), [rows]);
  const visible = useMemo(() => filterAndSortRows(rows, view), [rows, view]);
  const visibleIds = visible.map((r) => r.id);
  const allSelected = visible.length > 0 && visible.every((r) => r.selected);
  const someSelected = visible.some((r) => r.selected);
  const sortProps = { sort: view.sort, onSort: (sort: PayRunViewState['sort']) => setView({ ...view, sort }) };

  return (
    <TooltipProvider>
      <PayRunTableToolbar
        value={view}
        onChange={setView}
        shown={visible.length}
        total={rows.length}
        departments={departments}
        payFilters={['with_pay', 'zero_pay', 'has_advances', 'has_adjustments']}
      />
      <div className="flex-1 min-h-0 overflow-auto">
      <Table>
        <TableHeader className="sticky top-0 bg-background z-10">
          <TableRow>
            <TableHead className="w-10">
              <Checkbox
                checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                onCheckedChange={(c) => onToggleAll(c === true, visibleIds)}
                aria-label={visible.length === rows.length ? 'Select all employees' : 'Select shown employees'}
                title={visible.length === rows.length ? 'Select all' : `Select the ${visible.length} shown`}
              />
            </TableHead>
            <SortableHead label="Employee" sortKey="name" {...sortProps} />
            <SortableHead label="Basic (₦)" sortKey="basic" numeric className="text-right" {...sortProps} />
            <SortableHead label="Regular pay (₦)" sortKey="regular" numeric className="text-right" {...sortProps} />
            <SortableHead label="Incentive" sortKey="incentive" numeric {...sortProps} />
            <SortableHead label="Overtime" sortKey="overtime" numeric {...sortProps} />
            <SortableHead label="Bonus" sortKey="bonus" numeric {...sortProps} />
            <SortableHead label="Other +/−" sortKey="adjustments" numeric className="text-right" {...sortProps} />
            <SortableHead label="Advances (₦)" sortKey="advances" numeric className="text-right" {...sortProps} />
            <SortableHead label="Gross (₦)" sortKey="gross" numeric className="text-right" {...sortProps} />
            <SortableHead label="Pension (₦)" sortKey="pension" numeric className="text-right" {...sortProps} />
            <SortableHead label="PAYE (₦)" sortKey="paye" numeric className="text-right" {...sortProps} />
            <SortableHead label="Est. net (₦)" sortKey="net" numeric className="text-right" {...sortProps} />
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.length === 0 && (
            <TableRow>
              <TableCell colSpan={13} className="py-10 text-center text-sm text-muted-foreground">
                No employees match the search or filters.
              </TableCell>
            </TableRow>
          )}
          {visible.map(({ employee, entry, plan, amounts }) => {
            const { parts, incentive, overtime, bonus, estimate, advanceEarnings, recovery, netAfterAdvances } = amounts;
            const recurring = (estimate.otherDeductionLines ?? []).filter((d) => d.recurring);
            const disabled = !entry.selected;
            return (
              <TableRow key={employee.id} className={disabled ? 'opacity-50' : ''}>
                <TableCell>
                  <Checkbox checked={entry.selected} onCheckedChange={(c) => onToggle(employee.id, !!c)} />
                </TableCell>
                <TableCell>
                  <p className="font-medium">{employee.first_name} {employee.last_name}</p>
                  <p className="text-xs text-muted-foreground">{employee.employee_number}</p>
                </TableCell>
                <TableCell className="text-right tabular-nums text-sm">{formatCurrency(parts.basic)}</TableCell>
                <TableCell className="text-right tabular-nums text-sm">
                  <Tooltip>
                    <TooltipTrigger className="underline decoration-dotted underline-offset-2">
                      {formatCurrency(parts.total)}
                    </TooltipTrigger>
                    <TooltipContent className="text-xs">
                      {parts.lines.map((l) => (
                        <div key={l.key}>{structureLineLabel(l)}: {formatCurrency(l.amount)}{l.pensionable ? '' : ' (not pensionable)'}</div>
                      ))}
                    </TooltipContent>
                  </Tooltip>
                </TableCell>
                {(['incentive', 'overtime', 'bonusAdHoc'] as const).map((field) => (
                  <TableCell key={field}>
                    <AdHocCell
                      value={entry[field] ?? NO_AD_HOC}
                      disabled={disabled}
                      resolved={field === 'incentive' ? incentive : field === 'overtime' ? overtime : bonus}
                      formatCurrency={formatCurrency}
                      onChange={(v) => onAdHocChange(employee.id, field, v)}
                    />
                  </TableCell>
                ))}
                <TableCell className="text-right">
                  <PayRunAdjustmentsEditor
                    employeeName={`${employee.first_name} ${employee.last_name}`}
                    disabled={disabled}
                    earnings={entry.extraEarnings ?? []}
                    deductions={entry.deductions ?? []}
                    recurring={recurring}
                    periodBasic={parts.basic}
                    format={formatCurrency}
                    onChange={(next) => onAdjustmentsChange?.(employee.id, next)}
                  />
                  {(estimate.deductionShortfall ?? 0) > 0 && entry.selected && (
                    <p className="mt-0.5 text-[11px] text-amber-700">₦{formatCurrency(estimate.deductionShortfall!)} not taken: net pay would go below zero</p>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums text-sm">
                  {plan && plan.items.length ? (
                    <Tooltip>
                      <TooltipTrigger className="underline decoration-dotted underline-offset-2">
                        {formatCurrency(advanceEarnings || recovery)}
                      </TooltipTrigger>
                      <TooltipContent className="text-xs space-y-0.5">
                        {advanceEarnings > 0 && <div>Added to gross (taxed{overtimeAdvancePensionable && plan.overtime > 0 ? ', pension on overtime' : ''}): ₦{formatCurrency(advanceEarnings)}</div>}
                        <div>Deducted from net (already paid): ₦{formatCurrency(recovery)}</div>
                        <div className="text-muted-foreground">{plan.items.length} advance{plan.items.length === 1 ? '' : 's'}</div>
                      </TooltipContent>
                    </Tooltip>
                  ) : '-'}
                </TableCell>
                <TableCell className="text-right tabular-nums text-sm font-medium">
                  {entry.selected ? formatCurrency(estimate.grossPay) : '-'}
                </TableCell>
                <TableCell className="text-right tabular-nums text-sm">{entry.selected ? formatCurrency(estimate.cppContribution) : '-'}</TableCell>
                <TableCell className="text-right tabular-nums text-sm">{entry.selected ? formatCurrency(estimate.federalTax) : '-'}</TableCell>
                <TableCell className="text-right tabular-nums text-sm font-medium">{entry.selected ? formatCurrency(netAfterAdvances) : '-'}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </div>
    </TooltipProvider>
  );
}
