import { useState, useEffect, useMemo } from 'react';
import { effectivePayrollPolicy } from '@/lib/payroll/companyPayrollPolicy';
import { Clock, Save, Calculator, AlertCircle, Play, FileCheck, FileWarning, HandCoins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { usePayrollProcessing, type TimesheetEntry as ProcessingTimesheetEntry } from '@/hooks/usePayrollProcessing';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { getCountryLocalization } from '@/data/countryLocalizations';
import { getLocaleForCountry } from '@/lib/localizedCurrencyFormatter';
import { usePayrollLocalization } from '@/hooks/usePayrollLocalization';
import { NigeriaPayRunInputs } from '@/components/payroll/NigeriaPayRunInputs';
import { PayRunTableToolbar, SortableHead } from '@/components/payroll/PayRunTableControls';
import { DEFAULT_VIEW, departmentsOf, filterAndSortRows, type PayRunViewState } from '@/lib/payroll/payRunTableView';
import { nigeriaEntryAmounts as nigeriaEntryAmountsFor, type AdHocField, type RunDeductionInput, type RunEarningInput } from '@/lib/payroll/nigeriaPayRunAmounts';
import type { AdHocInput } from '@/lib/payroll/nigeriaEarnings';
import { useQuery } from '@tanstack/react-query';
import { advanceStatuses, payrollPolicyFrom, planAdvancesForRun, type AdvancePlan, type AdvanceRecovery, type PayrollAdvance } from '@/lib/payroll/payrollAdvances';

interface Employee {
  id: string;
  employee_number: string;
  first_name: string;
  last_name: string;
  employment_type: string;
  pay_frequency: string;
  annual_salary: number | null;
  hourly_rate: number | null;
  statutory_profile?: unknown;
  compensation_structure?: unknown;
  cpp_exempt?: boolean | null;
  ei_exempt?: boolean | null;
}

interface ApprovedTimesheet {
  id: string;
  employee_id: string;
  total_regular_hours: number | null;
  total_overtime_hours: number | null;
  period_start: string;
  period_end: string;
}

interface TimesheetEntry {
  employeeId: string;
  regularHours: number;
  overtimeHours: number;
  vacationHours: number;
  sickHours: number;
  bonus: number;
  commission: number;
  selected: boolean;
  hasApprovedTimesheet: boolean;
  timesheetId?: string;
  // Nigeria: ad hoc pay as % of basic or a fixed amount.
  incentive?: AdHocInput;
  overtime?: AdHocInput;
  bonusAdHoc?: AdHocInput;
  extraEarnings?: RunEarningInput[];
  deductions?: RunDeductionInput[];
}

interface TimesheetEntryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payRunId?: string;
  periodStart: Date;
  periodEnd: Date;
  onSave?: () => void;
}

export function TimesheetEntryDialog({
  open,
  onOpenChange,
  payRunId,
  periodStart,
  periodEnd,
  onSave,
}: TimesheetEntryDialogProps) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [timesheets, setTimesheets] = useState<Record<string, TimesheetEntry>>({});
  const [approvedTimesheets, setApprovedTimesheets] = useState<ApprovedTimesheet[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const { organization } = useCurrentOrganization();
  
  const { processPayRun } = usePayrollProcessing();
  const { payrollConfig, countryCode } = usePayrollLocalization();

  const isNg = countryCode === 'NG';
  const payPeriodEndStr = format(periodEnd, 'yyyy-MM-dd');
  const advancePolicy = payrollPolicyFrom(organization);

  // Advances paid before the period end that this run will bring in.
  const { data: advancePlans } = useQuery({
    queryKey: ['pay-run-advances', organization?.id, payRunId, payPeriodEndStr],
    enabled: open && !!organization?.id,
    queryFn: async (): Promise<Map<string, AdvancePlan>> => {
      const { data: adv, error } = await supabase
        .from('payroll_advances')
        .select('id, employee_id, advance_type, amount, paid_date, reference, cancelled_at')
        .eq('organization_id', organization!.id)
        .is('cancelled_at', null)
        .lte('paid_date', payPeriodEndStr);
      if (error || !adv?.length) return new Map();
      const { data: recs } = await supabase
        .from('payroll_advance_recoveries')
        .select('advance_id, pay_run_id, amount_recovered, earnings_included')
        .in('advance_id', adv.map((a) => a.id));
      const statuses = advanceStatuses(adv as PayrollAdvance[], (recs ?? []) as AdvanceRecovery[], payRunId);
      const plans = new Map<string, AdvancePlan>();
      for (const id of new Set(adv.map((a) => a.employee_id))) {
        const plan = planAdvancesForRun(statuses, id, payPeriodEndStr);
        if (plan.items.length) plans.set(id, plan);
      }
      return plans;
    },
  });
  const advanceSummary = useMemo(() => {
    const plans = [...(advancePlans?.values() ?? [])];
    return {
      employees: plans.length,
      count: plans.reduce((s, p) => s + p.items.length, 0),
      earnings: plans.reduce((s, p) => s + p.overtime + p.otherEarnings, 0),
      outstanding: plans.reduce((s, p) => s + p.items.reduce((x, i) => x + i.outstanding, 0), 0),
    };
  }, [advancePlans]);
  // Company payroll rules (stored policy + known company defaults) drive the split.
  const ngPolicy = useMemo(() => effectivePayrollPolicy(organization), [organization]);
  const nigeriaEntryAmounts = (...args: Parameters<typeof nigeriaEntryAmountsFor>) =>
    nigeriaEntryAmountsFor(args[0], args[1], args[2], args[3], ngPolicy);
  const ngAdvances = (empId: string) => {
    const plan = advancePlans?.get(empId);
    return plan ? { plan, overtimePensionable: advancePolicy.overtimeAdvancePensionable } : undefined;
  };
  const localization = getCountryLocalization(countryCode);
  const locale = getLocaleForCountry(countryCode);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: localization.currency,
    }).format(value);
  };

  // Calculate default hours based on pay frequency
  const getDefaultRegularHours = (payFrequency: string) => {
    switch (payFrequency) {
      case 'weekly': return 40;
      case 'bi_weekly': return 80;
      case 'semi_monthly': return 86.67;
      case 'monthly': return 173.33;
      default: return 80;
    }
  };

  useEffect(() => {
    if (open && organization?.id) {
      fetchEmployeesAndTimesheets();
    }
  }, [open, organization?.id]);

  const fetchEmployeesAndTimesheets = async () => {
    setIsLoading(true);
    try {
      // Fetch active and onboarding employees for this organization
      const { data: empData, error: empError } = await supabase
        .from('employees')
        .select('*')
        .eq('organization_id', organization?.id)
        .is('deleted_at', null)
        .in('status', ['active', 'onboarding'])
        .order('last_name');

      if (empError) throw empError;

      // Fetch approved timesheets that overlap with the pay period
      // A timesheet overlaps if its start is <= pay period end AND its end is >= pay period start
      const periodStartStr = format(periodStart, 'yyyy-MM-dd');
      const periodEndStr = format(periodEnd, 'yyyy-MM-dd');
      
      const { data: tsData, error: tsError } = await supabase
        .from('employee_timesheets')
        .select('id, employee_id, total_regular_hours, total_overtime_hours, period_start, period_end')
        .eq('organization_id', organization?.id)
        .eq('status', 'approved')
        .is('pay_run_id', null) // Only get timesheets not already linked to a pay run
        .lte('period_start', periodEndStr)
        .gte('period_end', periodStartStr);

      if (tsError) throw tsError;

      setEmployees(empData || []);
      setApprovedTimesheets(tsData || []);
      
      // Initialize timesheets for each employee, using approved timesheet data if available
      const initialTimesheets: Record<string, TimesheetEntry> = {};
      (empData || []).forEach((emp) => {
        const approvedTs = (tsData || []).find(ts => ts.employee_id === emp.id);
        
        initialTimesheets[emp.id] = {
          employeeId: emp.id,
          regularHours: approvedTs?.total_regular_hours ?? getDefaultRegularHours(emp.pay_frequency),
          overtimeHours: approvedTs?.total_overtime_hours ?? 0,
          vacationHours: 0,
          sickHours: 0,
          bonus: 0,
          commission: 0,
          selected: true,
          hasApprovedTimesheet: !!approvedTs,
          timesheetId: approvedTs?.id,
        };
      });
      setTimesheets(initialTimesheets);
    } catch (error: any) {
      console.error('Error fetching data:', error);
      toast.error('Failed to load employees and timesheets');
    } finally {
      setIsLoading(false);
    }
  };

  const updateTimesheet = (employeeId: string, field: keyof TimesheetEntry, value: number | boolean) => {
    setTimesheets(prev => ({
      ...prev,
      [employeeId]: {
        ...prev[employeeId],
        [field]: value,
      },
    }));
  };

  const updateAdHoc = (employeeId: string, field: AdHocField, value: AdHocInput) => {
    setTimesheets(prev => ({ ...prev, [employeeId]: { ...prev[employeeId], [field]: value } }));
  };

  const updateAdjustments = (employeeId: string, next: { extraEarnings: RunEarningInput[]; deductions: RunDeductionInput[] }) => {
    setTimesheets(prev => ({ ...prev, [employeeId]: { ...prev[employeeId], ...next } }));
  };

  const calculateGrossPay = (employee: Employee, entry: TimesheetEntry): number => {
    if (isNg) return nigeriaEntryAmounts(employee, entry, payPeriodEndStr, ngAdvances(employee.id)).estimate.grossPay;
    if (employee.annual_salary) {
      // Salaried employee - calculate per-period amount
      const periodsPerYear = employee.pay_frequency === 'weekly' ? 52 
        : employee.pay_frequency === 'bi_weekly' ? 26
        : employee.pay_frequency === 'semi_monthly' ? 24
        : 12;
      const basePay = employee.annual_salary / periodsPerYear;
      const overtimePay = employee.hourly_rate 
        ? entry.overtimeHours * employee.hourly_rate * 1.5 
        : 0;
      return basePay + overtimePay + entry.bonus + entry.commission;
    } else if (employee.hourly_rate) {
      // Hourly employee
      const regularPay = entry.regularHours * employee.hourly_rate;
      const overtimePay = entry.overtimeHours * employee.hourly_rate * 1.5;
      const vacationPay = entry.vacationHours * employee.hourly_rate;
      const sickPay = entry.sickHours * employee.hourly_rate;
      return regularPay + overtimePay + vacationPay + sickPay + entry.bonus + entry.commission;
    }
    return 0;
  };

  const getTotalHours = (entry: TimesheetEntry): number => {
    return entry.regularHours + entry.overtimeHours + entry.vacationHours + entry.sickHours;
  };

  const selectedCount = Object.values(timesheets).filter(t => t.selected).length;
  const totalGrossPay = employees.reduce((sum, emp) => {
    const entry = timesheets[emp.id];
    if (entry?.selected) {
      return sum + calculateGrossPay(emp, entry);
    }
    return sum;
  }, 0);

  const handleProcessPayRun = async () => {
    if (!payRunId) {
      toast.error('No pay run selected');
      return;
    }

    // Build timesheet entries for processing
    const timesheetEntries: ProcessingTimesheetEntry[] = employees
      .filter(emp => timesheets[emp.id]?.selected)
      .map(emp => {
        const entry = timesheets[emp.id];
        if (isNg) {
          const ng = nigeriaEntryAmounts(emp, entry, payPeriodEndStr);
          return {
            employeeId: emp.id,
            regularHours: entry.regularHours,
            overtimeHours: 0,
            vacationHours: 0,
            sickHours: 0,
            bonus: ng.bonus,
            commission: ng.incentive, // stored as incentive on Nigerian slips
            otherEarnings: 0,
            overtimeAmount: ng.overtime,
            adHocEarnings: ng.adHocEarnings,
            deductions: ng.runDeductions,
          };
        }
        return {
          employeeId: emp.id,
          regularHours: entry.regularHours,
          overtimeHours: entry.overtimeHours,
          vacationHours: entry.vacationHours,
          sickHours: entry.sickHours,
          bonus: entry.bonus,
          commission: entry.commission,
          otherEarnings: 0,
        };
      });

    try {
      // Collect timesheet IDs to link to pay run
      const timesheetIds = employees
        .filter(emp => timesheets[emp.id]?.selected && timesheets[emp.id]?.timesheetId)
        .map(emp => timesheets[emp.id].timesheetId!);

      await processPayRun.mutateAsync({
        payRunId,
        timesheets: timesheetEntries,
        timesheetIds,
      });
      onSave?.();
      onOpenChange(false);
    } catch (error) {
      // Error handled by hook
    }
  };

  const approvedCount = Object.values(timesheets).filter(t => t.hasApprovedTimesheet).length;

  /** Select or clear every employee, or only those given (the rows currently shown). */
  const selectAll = (checked: boolean, ids?: string[]) => {
    setTimesheets(prev => {
      const updated = { ...prev };
      (ids ?? Object.keys(updated)).forEach(id => {
        if (updated[id]) updated[id] = { ...updated[id], selected: checked };
      });
      return updated;
    });
  };

  // Search / filter / sort for the hours-based table (the Nigerian table keeps its own).
  const [view, setView] = useState<PayRunViewState>(DEFAULT_VIEW);
  const genericRows = useMemo(() => employees.flatMap((employee) => {
    const entry = timesheets[employee.id];
    if (!entry) return [];
    const gross = calculateGrossPay(employee, entry);
    return [{
      id: employee.id,
      name: `${employee.first_name} ${employee.last_name}`,
      number: employee.employee_number || '',
      department: (employee as { department?: string | null }).department ?? null,
      selected: entry.selected,
      values: {
        regularHours: entry.regularHours, overtimeHours: entry.overtimeHours, vacationHours: entry.vacationHours,
        sickHours: entry.sickHours, bonus: entry.bonus, gross,
      },
      flags: { zeroPay: gross <= 0, hasTimesheet: entry.hasApprovedTimesheet },
      employee,
      entry,
      gross,
    }];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [employees, timesheets]);
  const genericVisible = useMemo(() => filterAndSortRows(genericRows, view), [genericRows, view]);
  const genericSort = { sort: view.sort, onSort: (sort: PayRunViewState['sort']) => setView({ ...view, sort }) };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${isNg ? 'sm:max-w-[1520px]' : 'sm:max-w-6xl'} max-h-[90vh] overflow-hidden flex flex-col`}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="w-5 h-5" />
            {isNg ? 'Pay Run Inputs' : 'Timesheet Entry'}
          </DialogTitle>
          <p className="text-sm text-muted-foreground">
            Pay Period: {format(periodStart, 'MMM d')} - {format(periodEnd, 'MMM d, yyyy')}
          </p>
        </DialogHeader>

        {/* Summary Cards */}
        <div className="grid grid-cols-4 gap-4 py-4">
          <Card className="p-3">
            <p className="text-xs text-muted-foreground">Selected Employees</p>
            <p className="text-xl font-bold">{selectedCount}</p>
          </Card>
          <Card className="p-3">
            <div className="flex items-center gap-1">
              <FileCheck className="w-3 h-3 text-success" />
              <p className="text-xs text-muted-foreground">Approved Timesheets</p>
            </div>
            <p className="text-xl font-bold text-success">{approvedCount}</p>
          </Card>
          {isNg ? (
            <Card className="p-3">
              <p className="text-xs text-muted-foreground">Est. Net Pay</p>
              <p className="text-xl font-bold">
                {formatCurrency(employees.reduce((sum, emp) => {
                  const entry = timesheets[emp.id];
                  return entry?.selected ? sum + nigeriaEntryAmounts(emp, entry, payPeriodEndStr, ngAdvances(emp.id)).netAfterAdvances : sum;
                }, 0))}
              </p>
            </Card>
          ) : (
          <Card className="p-3">
            <p className="text-xs text-muted-foreground">Total Hours</p>
            <p className="text-xl font-bold">
              {Object.values(timesheets)
                .filter(t => t.selected)
                .reduce((sum, t) => sum + getTotalHours(t), 0)
                .toFixed(1)}
            </p>
          </Card>
          )}
          <Card className="p-3">
            <p className="text-xs text-muted-foreground">Est. Gross Pay</p>
            <p className="text-xl font-bold text-success">{formatCurrency(totalGrossPay)}</p>
          </Card>
        </div>

        {advanceSummary.count > 0 && (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
            <HandCoins className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {advanceSummary.count} advance{advanceSummary.count === 1 ? '' : 's'} for {advanceSummary.employees} employee{advanceSummary.employees === 1 ? '' : 's'} will be included:
              {advanceSummary.earnings > 0 && <> {formatCurrency(advanceSummary.earnings)} added to gross pay and taxed{isNg && advancePolicy.overtimeAdvancePensionable ? ' (pension on overtime advances)' : ''};</>}
              {' '}up to {formatCurrency(advanceSummary.outstanding)} deducted from net pay as already paid.
            </span>
          </div>
        )}

        {/* Employee Timesheets Table */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden border rounded-lg">
          {isLoading ? (
            <div className="flex items-center justify-center h-48">
              <p className="text-muted-foreground">Loading employees...</p>
            </div>
          ) : employees.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-48 gap-2">
              <AlertCircle className="w-8 h-8 text-muted-foreground" />
              <p className="text-muted-foreground">No active employees found</p>
              <p className="text-xs text-muted-foreground">Add employees first to create timesheets</p>
            </div>
          ) : isNg ? (
            <NigeriaPayRunInputs
              employees={employees}
              entries={timesheets}
              payPeriodEnd={payPeriodEndStr}
              formatCurrency={formatCurrency}
              onToggle={(id, sel) => updateTimesheet(id, 'selected', sel)}
              onToggleAll={selectAll}
              onAdHocChange={updateAdHoc}
              onAdjustmentsChange={updateAdjustments}
              payrollPolicy={ngPolicy}
              advances={advancePlans}
              overtimeAdvancePensionable={advancePolicy.overtimeAdvancePensionable}
            />
          ) : (
            <>
            <PayRunTableToolbar
              value={view}
              onChange={setView}
              shown={genericVisible.length}
              total={genericRows.length}
              departments={departmentsOf(genericRows)}
              payFilters={['with_pay', 'zero_pay', 'has_timesheet', 'no_timesheet']}
            />
            <div className="flex-1 min-h-0 overflow-auto">
            <Table>
              <TableHeader className="sticky top-0 bg-background z-10">
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={genericVisible.length > 0 && genericVisible.every((r) => r.selected) ? true : genericVisible.some((r) => r.selected) ? 'indeterminate' : false}
                      onCheckedChange={(checked) => selectAll(checked === true, genericVisible.map((r) => r.id))}
                      aria-label="Select shown employees"
                    />
                  </TableHead>
                  <SortableHead label="Employee" sortKey="name" {...genericSort} />
                  <TableHead>Type</TableHead>
                  <SortableHead label="Regular Hrs" sortKey="regularHours" numeric className="text-center w-24" {...genericSort} />
                  <SortableHead label="OT Hrs" sortKey="overtimeHours" numeric className="text-center w-24" {...genericSort} />
                  <SortableHead label="Vacation" sortKey="vacationHours" numeric className="text-center w-24" {...genericSort} />
                  <SortableHead label="Sick" sortKey="sickHours" numeric className="text-center w-24" {...genericSort} />
                  <SortableHead label="Bonus ($)" sortKey="bonus" numeric className="text-center w-28" {...genericSort} />
                  <SortableHead label="Gross Pay" sortKey="gross" numeric className="text-right w-28" {...genericSort} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {genericVisible.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">No employees match the search or filters.</TableCell>
                  </TableRow>
                )}
                {genericVisible.map(({ employee, entry, gross: grossPay }) => {
                  const isSalaried = !!employee.annual_salary;

                  return (
                    <TableRow 
                      key={employee.id}
                      className={!entry.selected ? 'opacity-50' : ''}
                    >
                      <TableCell>
                        <Checkbox
                          checked={entry.selected}
                          onCheckedChange={(checked) => 
                            updateTimesheet(employee.id, 'selected', !!checked)
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-start gap-2">
                          <div>
                            <p className="font-medium">
                              {employee.first_name} {employee.last_name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {employee.employee_number}
                            </p>
                          </div>
                          {entry.hasApprovedTimesheet ? (
                            <Badge variant="outline" className="text-xs bg-success/10 text-success border-success/30">
                              <FileCheck className="w-3 h-3 mr-1" />
                              Timesheet
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-xs bg-warning/10 text-warning border-warning/30">
                              <FileWarning className="w-3 h-3 mr-1" />
                              Manual
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {isSalaried ? 'Salary' : 'Hourly'}
                        </Badge>
                        {employee.hourly_rate && (
                          <p className="text-xs text-muted-foreground mt-1">
                            {formatCurrency(employee.hourly_rate)}/hr
                          </p>
                        )}
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          step="0.5"
                          value={entry.regularHours}
                          onChange={(e) => 
                            updateTimesheet(employee.id, 'regularHours', parseFloat(e.target.value) || 0)
                          }
                          className="w-20 text-center h-8"
                          disabled={!entry.selected}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          step="0.5"
                          value={entry.overtimeHours}
                          onChange={(e) => 
                            updateTimesheet(employee.id, 'overtimeHours', parseFloat(e.target.value) || 0)
                          }
                          className="w-20 text-center h-8"
                          disabled={!entry.selected}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          step="0.5"
                          value={entry.vacationHours}
                          onChange={(e) => 
                            updateTimesheet(employee.id, 'vacationHours', parseFloat(e.target.value) || 0)
                          }
                          className="w-20 text-center h-8"
                          disabled={!entry.selected}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          step="0.5"
                          value={entry.sickHours}
                          onChange={(e) => 
                            updateTimesheet(employee.id, 'sickHours', parseFloat(e.target.value) || 0)
                          }
                          className="w-20 text-center h-8"
                          disabled={!entry.selected}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={entry.bonus}
                          onChange={(e) => 
                            updateTimesheet(employee.id, 'bonus', parseFloat(e.target.value) || 0)
                          }
                          className="w-24 text-center h-8"
                          disabled={!entry.selected}
                        />
                      </TableCell>
                      <TableCell className="text-right font-mono font-medium">
                        {entry.selected ? formatCurrency(grossPay) : '-'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-4 border-t">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Calculator className="w-4 h-4" />
            <span>
              {payrollConfig.remittances.columns.pension}, {payrollConfig.remittances.columns.socialInsurance}, and taxes calculated automatically using {payrollConfig.remittances.authority} {periodEnd.getFullYear()} rates
            </span>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button 
              onClick={handleProcessPayRun}
              disabled={processPayRun.isPending || selectedCount === 0}
              className="bg-accent hover:bg-accent/90"
            >
              <Play className="w-4 h-4 mr-2" />
              {processPayRun.isPending ? 'Processing...' : `Process Pay Run (${selectedCount})`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
