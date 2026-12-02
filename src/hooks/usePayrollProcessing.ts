import { useMutation, useQueryClient } from '@tanstack/react-query';
import { effectivePayrollPolicy } from '@/lib/payroll/companyPayrollPolicy';
import { supabase } from '@/integrations/supabase/client';
import { useCurrentOrganization } from './useOrganization';
import { toast } from 'sonner';
import { 
  calculatePayStub, 
  getDefaultTD1Claims, 
  calculatePayRunTotals,
  type EmployeePayInfo,
  type PayStubCalculation 
} from '@/lib/payrollCalculator';
import { postPayrollJournalEntries } from '@/lib/payrollJournalPosting';
import { recordPayrollTaxes } from '@/lib/ngTax/integration';
import { getPayPeriodsPerYear } from '@/lib/payrollCalculator';
import { calculateNigeriaPayStub, isNigeria, nigeriaProfileFromStatutory, NG_PENSION_EMPLOYEE_RATE } from '@/lib/payroll/nigeriaPayStub';
import {
  advanceStatuses,
  allocateRecovery,
  payrollPolicyFrom,
  planAdvancesForRun,
  type AdvanceRecovery,
  type PayrollAdvance,
  type RecoveryLine,
} from '@/lib/payroll/payrollAdvances';
import { resolvePayStructure, type AdHocEarning, type OtherDeduction } from '@/lib/payroll/payStructure';

export interface TimesheetEntry {
  employeeId: string;
  regularHours: number;
  overtimeHours: number;
  vacationHours: number;
  sickHours: number;
  bonus: number;
  commission: number;
  otherEarnings: number;
  /** Overtime as an amount (Nigeria: % of basic or fixed, resolved by the pay-run screen). */
  overtimeAmount?: number;
  /** Nigeria: one-off earnings on this run (taxable; pensionable when flagged), in naira. */
  adHocEarnings?: AdHocEarning[];
  /** Nigeria: one-off deductions on this run (salary advance, OT, fines, …), in naira. */
  deductions?: OtherDeduction[];
}

export function usePayrollProcessing() {
  const { organization } = useCurrentOrganization();
  const queryClient = useQueryClient();

  // Process a pay run - generate pay stubs for all employees
  const processPayRun = useMutation({
    mutationFn: async ({ 
      payRunId, 
      timesheets,
      timesheetIds = [],
    }: { 
      payRunId: string; 
      timesheets: TimesheetEntry[];
      timesheetIds?: string[];
    }) => {
      if (!organization?.id) throw new Error('No organization selected');
      
      // Fetch employees fresh from DB to avoid stale React Query cache
      const { data: freshEmployees, error: empError } = await supabase
        .from('employees')
        .select('*')
        .eq('organization_id', organization.id)
        .is('deleted_at', null);
      
      if (empError) throw empError;
      if (!freshEmployees || freshEmployees.length === 0) {
        throw new Error('No active employees found for this organization.');
      }

      // Fetch the current pay run so we can scope YTD totals to its tax (calendar) year.
      const { data: payRun, error: payRunError } = await supabase
        .from('pay_runs')
        .select('id, organization_id, pay_period_end, pay_date')
        .eq('id', payRunId)
        .maybeSingle();
      if (payRunError) throw payRunError;
      if (!payRun) throw new Error('Pay run not found');

      const payStubsToInsert: any[] = [];
      const calculatedStubs: PayStubCalculation[] = [];
      // Nigerian organisations use Nigerian rules (NTA 2025 PAYE, PRA 2014 pension, NHF, NSITF),
      // not the Canadian CPP/EI/T4032 calculator.
      const isNg = isNigeria(organization?.country);
      const ngLedgerInputs = new Map<string, { pensionEmployee: number; nhfEmployee: number; periods: number; paye: number; annualRent?: number }>();

      // Advances paid since the last run (overtime advances, salary advances, …) are brought
      // into this run: earnings advances are taxed, and everything already paid is deducted
      // from net pay. Recoveries for this run are ignored so re-processing starts afresh.
      const policy = payrollPolicyFrom(organization);
      let advanceStatusList = advanceStatuses([], []);
      {
        const ids = timesheets.map((t) => t.employeeId);
        const { data: advRows, error: advErr } = await supabase
          .from('payroll_advances')
          .select('id, employee_id, advance_type, amount, paid_date, reference, description, cancelled_at')
          .eq('organization_id', payRun.organization_id)
          .in('employee_id', ids)
          .is('cancelled_at', null)
          .lte('paid_date', payRun.pay_period_end);
        if (advErr) {
          console.warn('Payroll advances not loaded (run the payroll_advances migration):', advErr.message);
        } else if (advRows?.length) {
          const { data: recRows, error: recErr } = await supabase
            .from('payroll_advance_recoveries')
            .select('advance_id, pay_run_id, amount_recovered, earnings_included')
            .in('advance_id', advRows.map((a) => a.id));
          if (recErr) throw recErr;
          advanceStatusList = advanceStatuses(advRows as PayrollAdvance[], (recRows ?? []) as AdvanceRecovery[], payRunId);
        }
      }
      const recoveriesByEmployee = new Map<string, RecoveryLine[]>();

      for (const timesheet of timesheets) {
        const employee = freshEmployees.find(e => e.id === timesheet.employeeId);
        if (!employee) {
          console.warn(`Employee ${timesheet.employeeId} not found, skipping`);
          continue;
        }

        // Get employee's TD1 data or use defaults
        const { data: td1Data } = await supabase
          .from('employee_td1')
          .select('*')
          .eq('employee_id', employee.id)
          .order('tax_year', { ascending: false })
          .limit(1)
          .maybeSingle();

        const defaultClaims = getDefaultTD1Claims(employee.province);
        const federalClaim = td1Data?.total_claim_amount || defaultClaims.federalClaim;
        const provincialClaim = defaultClaims.provincialClaim;
        const additionalTax = td1Data?.additional_tax_deduction || 0;

        // Get YTD totals from previous pay stubs WITHIN THE SAME TAX YEAR.
        // Canadian payroll year = calendar year (Jan 1 – Dec 31), so January is month 1.
        const currentRunYear = new Date(
          payRun.pay_period_end || payRun.pay_date || new Date().toISOString()
        ).getUTCFullYear();
        const yearStart = `${currentRunYear}-01-01`;
        const yearEnd = `${currentRunYear}-12-31`;

        const { data: ytdData } = await supabase
          .from('pay_stubs')
          .select('gross_pay, cpp_contribution, ei_premium, federal_tax, provincial_tax, pay_runs!inner(pay_period_end, organization_id)')
          .eq('employee_id', employee.id)
          .eq('pay_runs.organization_id', payRun.organization_id)
          .gte('pay_runs.pay_period_end', yearStart)
          .lte('pay_runs.pay_period_end', yearEnd)
          .not('pay_run_id', 'eq', payRunId);

        const ytdGross = ytdData?.reduce((sum, p) => sum + (p.gross_pay || 0), 0) || 0;
        const ytdCpp = ytdData?.reduce((sum, p) => sum + (p.cpp_contribution || 0), 0) || 0;
        const ytdEi = ytdData?.reduce((sum, p) => sum + (p.ei_premium || 0), 0) || 0;
        const ytdFederalTax = ytdData?.reduce((sum, p) => sum + (p.federal_tax || 0), 0) || 0;
        const ytdProvincialTax = ytdData?.reduce((sum, p) => sum + (p.provincial_tax || 0), 0) || 0;

        // Build pay info
        const payInfo: EmployeePayInfo = {
          employeeId: employee.id,
          province: employee.province,
          payFrequency: employee.pay_frequency,
          annualSalary: employee.annual_salary || undefined,
          hourlyRate: employee.hourly_rate || undefined,
          regularHours: timesheet.regularHours,
          overtimeHours: timesheet.overtimeHours,
          vacationHours: timesheet.vacationHours,
          sickHours: timesheet.sickHours,
          bonus: timesheet.bonus,
          commission: timesheet.commission,
          otherEarnings: timesheet.otherEarnings,
          overtimeAmount: timesheet.overtimeAmount,
          td1FederalClaim: federalClaim,
          td1ProvincialClaim: provincialClaim,
          additionalTaxDeduction: additionalTax,
          ytdGross,
          ytdCpp,
          ytdEi,
          ytdFederalTax,
          ytdProvincialTax,
          cppExempt: employee.cpp_exempt ?? false,
          eiExempt: employee.ei_exempt ?? false,
        };

        // Calculate pay stub
        const ngProfile = isNg
          ? nigeriaProfileFromStatutory(
            (employee as { statutory_profile?: unknown }).statutory_profile,
            effectivePayrollPolicy(organization),
          )
          : null;
        const advancePlan = planAdvancesForRun(advanceStatusList, employee.id, payRun.pay_period_end);
        if (ngProfile) {
          // Earnings structure (employee override → company default → standard 100/50/30/20),
          // the employee's recurring deductions, and this run's ad hoc earnings and deductions.
          const resolved = resolvePayStructure(
            (employee as { compensation_structure?: unknown }).compensation_structure,
            effectivePayrollPolicy(organization),
          );
          payInfo.payStructure = resolved.structure;
          payInfo.recurringDeductions = resolved.deductions;
          payInfo.adHocEarnings = timesheet.adHocEarnings;
          payInfo.runDeductions = timesheet.deductions;
          payInfo.advanceOvertime = advancePlan.overtime;
          payInfo.advanceOtherEarnings = advancePlan.otherEarnings;
          payInfo.pensionableExtra = policy.overtimeAdvancePensionable ? advancePlan.overtime : 0;
        } else {
          // Other countries' calculators take advance earnings as other earnings.
          payInfo.otherEarnings += advancePlan.overtime + advancePlan.otherEarnings;
        }
        const calculation = ngProfile
          ? calculateNigeriaPayStub(payInfo, ngProfile, payRun.pay_period_end)
          : calculatePayStub(payInfo);
        const recovery = allocateRecovery(advancePlan, calculation.netPay);
        if (recovery.total > 0) {
          calculation.totalDeductions = Math.round((calculation.totalDeductions + recovery.total) * 100) / 100;
          calculation.netPay = Math.round((calculation.netPay - recovery.total) * 100) / 100;
        }
        if (recovery.lines.length) recoveriesByEmployee.set(employee.id, recovery.lines);
        const advanceColumns = advancePlan.items.length
          ? {
              advance_overtime: ngProfile ? advancePlan.overtime : 0,
              advance_other_earnings: ngProfile ? advancePlan.otherEarnings : advancePlan.overtime + advancePlan.otherEarnings,
              advance_recovery: recovery.total,
              advance_details: recovery.lines.map((l) => ({
                advance_id: l.advanceId,
                type: l.type,
                paid_date: l.paidDate,
                reference: l.reference,
                amount: l.advanceAmount,
                included_in_earnings: l.earningsIncluded,
                recovered: l.amountRecovered,
                carried_forward: l.carriedForward,
              })),
            }
          : {};
        if (ngProfile) {
          ngLedgerInputs.set(employee.id, {
            pensionEmployee: calculation.cppContribution,
            nhfEmployee: calculation.eiPremium,
            periods: getPayPeriodsPerYear(employee.pay_frequency),
            paye: calculation.federalTax,
            annualRent: ngProfile.annualRent,
          });
        }
        calculatedStubs.push(calculation);

        // Build pay stub record
        payStubsToInsert.push({
          pay_run_id: payRunId,
          employee_id: employee.id,
          employee_mailing_address_line1: employee.address_line1 || null,
          employee_mailing_address_line2: employee.address_line2 || null,
          employee_mailing_city: employee.city || null,
          employee_mailing_region: employee.mailing_province || employee.province || null,
          employee_mailing_postal_code: employee.postal_code || null,
          employee_mailing_country: employee.country || null,
          employer_mailing_address_line1: (organization as any)?.address_line1 || null,
          employer_mailing_address_line2: (organization as any)?.address_line2 || null,
          employer_mailing_city: (organization as any)?.city || null,
          employer_mailing_region: (organization as any)?.province || null,
          employer_mailing_postal_code: (organization as any)?.postal_code || null,
          employer_mailing_country: typeof (organization as any)?.country === 'string'
            ? (organization as any).country
            : (organization as any)?.country?.name || null,
          regular_hours: timesheet.regularHours,
          overtime_hours: timesheet.overtimeHours,
          vacation_hours: timesheet.vacationHours,
          sick_hours: timesheet.sickHours,
          regular_earnings: calculation.regularEarnings,
          overtime_earnings: calculation.overtimeEarnings,
          vacation_pay: calculation.vacationPay,
          bonus: calculation.bonus,
          commission: calculation.commission,
          other_earnings: calculation.otherEarnings,
          gross_pay: calculation.grossPay,
          cpp_contribution: calculation.cppContribution + calculation.cpp2Contribution,
          ei_premium: calculation.eiPremium,
          federal_tax: calculation.federalTax,
          provincial_tax: calculation.provincialTax,
          other_deductions: Math.round((calculation.additionalTax + (calculation.otherDeductionsTotal ?? 0)) * 100) / 100,
          total_deductions: calculation.totalDeductions,
          net_pay: calculation.netPay,
          cpp_employer: calculation.cppEmployer + calculation.cpp2Employer,
          ei_employer: calculation.eiEmployer,
          ytd_gross: calculation.ytdGross,
          ytd_cpp: calculation.ytdCpp,
          ytd_ei: calculation.ytdEi,
          ytd_federal_tax: calculation.ytdFederalTax,
          ytd_provincial_tax: calculation.ytdProvincialTax,
          ...advanceColumns,
          ...(ngProfile
            ? {
                earnings_breakdown: (calculation.earningsBreakdown ?? []).map((l) => ({
                  key: l.key, label: l.label, pct_of_basic: l.pctOfBasic, pensionable: l.pensionable, amount: l.amount,
                })),
                ad_hoc_earnings: calculation.adHocEarnings?.length ? calculation.adHocEarnings : null,
                deduction_details: calculation.otherDeductionLines?.length ? calculation.otherDeductionLines : null,
              }
            : {}),
        });
      }

      // Guard: throw if no pay stubs were generated
      if (payStubsToInsert.length === 0) {
        throw new Error('No pay stubs generated. Verify employees exist and are not deleted.');
      }

      // Delete existing pay stubs for this pay run (in case of re-processing)
      await supabase.from('pay_stubs').delete().eq('pay_run_id', payRunId);

      // Insert new pay stubs
      let insertedStubs: any[] = [];
      if (payStubsToInsert.length > 0) {
        let { data: stubsData, error: stubsError } = await supabase
          .from('pay_stubs')
          .insert(payStubsToInsert)
          .select('id, employee_id, gross_pay');
        // Before the pay-structure migration runs, the breakdown columns don't exist yet:
        // save the stubs without them (amounts and totals are unaffected).
        if (stubsError && /earnings_breakdown|ad_hoc_earnings|deduction_details/.test(stubsError.message || '')) {
          console.warn('Pay-structure columns missing (run the pay_structure migration):', stubsError.message);
          const stripped = payStubsToInsert.map(({ earnings_breakdown: _e, ad_hoc_earnings: _a, deduction_details: _d, ...rest }) => rest);
          ({ data: stubsData, error: stubsError } = await supabase.from('pay_stubs').insert(stripped).select('id, employee_id, gross_pay'));
        }
        if (stubsError) throw stubsError;
        insertedStubs = stubsData ?? [];
      }

      // Record which advances this run brought in (re-processing deleted the old rows with the stubs).
      if (recoveriesByEmployee.size > 0) {
        const stubByEmployee = new Map(insertedStubs.map((st: { id: string; employee_id: string }) => [st.employee_id, st.id]));
        const rows = [...recoveriesByEmployee.entries()].flatMap(([employeeId, lines]) =>
          lines.map((l) => ({
            advance_id: l.advanceId,
            pay_run_id: payRunId,
            pay_stub_id: stubByEmployee.get(employeeId) ?? null,
            employee_id: employeeId,
            amount_recovered: l.amountRecovered,
            earnings_included: l.earningsIncluded,
          })),
        );
        await supabase.from('payroll_advance_recoveries').delete().eq('pay_run_id', payRunId);
        const { error: recInsertErr } = await supabase.from('payroll_advance_recoveries').insert(rows);
        if (recInsertErr) throw recInsertErr;
      }

      // NG Tax Engine — record PAYE + pension per stub (no-op for non-NG orgs)
      if (insertedStubs.length > 0 && organization?.id) {
        try {
          const payPeriodEnd = payRun.pay_period_end || new Date().toISOString().split('T')[0];
          await recordPayrollTaxes({
            organization_id: organization.id,
            pay_run_id: payRunId,
            pay_period_end: payPeriodEnd,
            journal_entry_id: null,
            stubs: insertedStubs.map((s: any) => {
              const ng = ngLedgerInputs.get(s.employee_id);
              return {
                pay_stub_id: s.id,
                gross_earnings: Number(s.gross_pay) || 0,
                periods_per_year: ng?.periods ?? 12,
                // Pension and NHF reliefs so the ledger PAYE matches the pay slip.
                pension_employee: ng?.pensionEmployee ?? 0,
                nhf_employee: ng?.nhfEmployee ?? 0,
                pension_base: ng ? ng.pensionEmployee / NG_PENSION_EMPLOYEE_RATE : Number(s.gross_pay) || 0,
                annual_rent: ng?.annualRent,
                paye_amount: ng?.paye,
              };
            }),
          });
        } catch (ngErr) {
          console.warn('NG payroll tax ledger write skipped:', ngErr);
        }
      }

      // Calculate pay run totals
      const totals = calculatePayRunTotals(calculatedStubs);

      // Update pay run with totals - move to approved status (processing is just transient)
      const { error: updateError } = await supabase
        .from('pay_runs')
        .update({
          status: 'approved',
          approved_at: new Date().toISOString(),
          total_gross: totals.totalGross,
          total_deductions: totals.totalDeductions,
          total_net: totals.totalNet,
          total_employer_contributions: totals.totalEmployerContributions,
          employee_count: totals.employeeCount,
        })
        .eq('id', payRunId);

      if (updateError) throw updateError;

      // Link timesheets to this pay run (mark as processed)
      if (timesheetIds.length > 0) {
        const { error: tsUpdateError } = await supabase
          .from('employee_timesheets')
          .update({ 
            pay_run_id: payRunId,
            status: 'processed',
          })
          .in('id', timesheetIds);

        if (tsUpdateError) {
          console.error('Failed to link timesheets:', tsUpdateError);
          // Non-critical error, don't throw
        }
      }

      return { payRunId, totals, payStubs: calculatedStubs };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pay-runs'] });
      queryClient.invalidateQueries({ queryKey: ['pay-stubs'] });
      queryClient.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Pay run processed successfully');
    },
    onError: (error) => {
      toast.error('Failed to process pay run: ' + error.message);
    },
  });

  // Approve a pay run
  const approvePayRun = useMutation({
    mutationFn: async (payRunId: string) => {
      const { data, error } = await supabase
        .from('pay_runs')
        .update({
          status: 'approved',
          approved_at: new Date().toISOString(),
        })
        .eq('id', payRunId)
        .select()
        .single();
      
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pay-runs'] });
      toast.success('Pay run approved');
    },
    onError: (error) => {
      toast.error('Failed to approve pay run: ' + error.message);
    },
  });

  // Mark pay run as paid AND post journal entries to GL
  const markPayRunPaid = useMutation({
    mutationFn: async (payRunId: string) => {
      if (!organization?.id) throw new Error('No organization selected');

      // Fetch pay run info for date
      const { data: payRun, error: fetchError } = await supabase
        .from('pay_runs')
        .select('pay_date')
        .eq('id', payRunId)
        .single();

      if (fetchError) throw fetchError;

      // Build a reference from pay run ID (last 8 chars)
      const payRunRef = payRunId.slice(-8).toUpperCase();

      // Post journal entries to General Ledger
      try {
        await postPayrollJournalEntries(
          payRunId,
          organization.id,
          payRunRef,
          payRun.pay_date
        );
      } catch (jeError) {
        console.error('Failed to post payroll journal entry:', jeError);
        // Continue even if JE fails (non-critical), but warn user
        toast.warning('Pay run marked paid, but could not post journal entry. Check GL accounts.');
      }

      // Update pay run status
      const { data, error } = await supabase
        .from('pay_runs')
        .update({ status: 'paid' })
        .eq('id', payRunId)
        .select()
        .single();
      
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pay-runs'] });
      queryClient.invalidateQueries({ queryKey: ['journal-entries'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      toast.success('Pay run marked as paid and posted to General Ledger');
    },
    onError: (error) => {
      toast.error('Failed to update pay run: ' + error.message);
    },
  });

  return {
    processPayRun,
    approvePayRun,
    markPayRunPaid,
  };
}
