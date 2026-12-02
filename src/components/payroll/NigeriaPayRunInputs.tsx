/**
 * Nigerian pay-run inputs: shows each employee's monthly structure (basic +
 * housing + transport + utility) and takes incentive, overtime and bonus as a
 * percentage of basic or a fixed amount. Estimated pension, PAYE and net pay
 * are previewed with the same calculator the pay run uses.
 */
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { NO_AD_HOC, type AdHocInput, type AdHocMode } from '@/lib/payroll/nigeriaEarnings';
import type { AdvancePlan } from '@/lib/payroll/payrollAdvances';
import {
  nigeriaEntryAmounts,
  type AdHocField,
  type NigeriaAdHocEntry,
  type NigeriaPayRunEmployee,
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
  onToggleAll: (selected: boolean) => void;
  onAdHocChange: (employeeId: string, field: AdHocField, value: AdHocInput) => void;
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
          className="h-8 w-[88px] text-right"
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

export function NigeriaPayRunInputs({ employees, entries, payPeriodEnd, onToggle, onToggleAll, onAdHocChange, advances, overtimeAdvancePensionable = false }: Props) {
  const formatCurrency = compact;
  const allSelected = employees.length > 0 && employees.every((e) => entries[e.id]?.selected);
  return (
    <TooltipProvider>
      <Table>
        <TableHeader className="sticky top-0 bg-background z-10">
          <TableRow>
            <TableHead className="w-10">
              <Checkbox checked={allSelected} onCheckedChange={(c) => onToggleAll(!!c)} />
            </TableHead>
            <TableHead>Employee</TableHead>
            <TableHead className="text-right">Basic (₦)</TableHead>
            <TableHead className="text-right">Regular pay (₦)</TableHead>
            <TableHead>Incentive</TableHead>
            <TableHead>Overtime</TableHead>
            <TableHead>Bonus</TableHead>
            <TableHead className="text-right">Advances (₦)</TableHead>
            <TableHead className="text-right">Gross (₦)</TableHead>
            <TableHead className="text-right">Pension (₦)</TableHead>
            <TableHead className="text-right">PAYE (₦)</TableHead>
            <TableHead className="text-right">Est. net (₦)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {employees.map((employee) => {
            const entry = entries[employee.id];
            if (!entry) return null;
            const plan = advances?.get(employee.id);
            const { parts, incentive, overtime, bonus, estimate, advanceEarnings, recovery, netAfterAdvances } = nigeriaEntryAmounts(
              employee, entry, payPeriodEnd, plan ? { plan, overtimePensionable: overtimeAdvancePensionable } : undefined,
            );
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
                      <div>Basic {formatCurrency(parts.basic)}</div>
                      <div>Housing (50%) {formatCurrency(parts.housing)}</div>
                      <div>Transport (30%) {formatCurrency(parts.transport)}</div>
                      <div>Utility/other (20%) {formatCurrency(parts.utility)}</div>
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
    </TooltipProvider>
  );
}
