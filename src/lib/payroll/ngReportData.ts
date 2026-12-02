/**
 * Loads what the Nigerian payroll reports need: processed pay slips (approved or paid
 * runs) for the period plus the month before it, and every employee of the organisation
 * (leavers included, for headcount and annual returns).
 */
import { supabase } from '@/integrations/supabase/client';
import type { NgReportEmployee, NgReportPeriod, NgReportStub } from './ngPayrollReports';

const STUB_COLUMNS =
  'employee_id, pay_run_id, regular_earnings, overtime_earnings, vacation_pay, bonus, commission, other_earnings, gross_pay, cpp_contribution, cpp_employer, ei_premium, ei_employer, federal_tax, provincial_tax, other_deductions, total_deductions, net_pay';

function monthBefore(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
}

export async function loadNgReportData(organizationId: string, period: NgReportPeriod): Promise<{ stubs: NgReportStub[]; employees: NgReportEmployee[] }> {
  const { data: runs, error: runErr } = await supabase
    .from('pay_runs')
    .select('id, pay_period_start, pay_period_end, pay_date, status')
    .eq('organization_id', organizationId)
    .in('status', ['approved', 'paid'])
    .gte('pay_period_end', monthBefore(period.from))
    .lte('pay_period_end', period.to);
  if (runErr) throw runErr;

  const { data: emps, error: empErr } = await supabase
    .from('employees')
    .select('id, employee_number, first_name, last_name, province, department, job_title, hire_date, termination_date, status, nin, statutory_profile')
    .eq('organization_id', organizationId)
    .is('deleted_at', null);
  if (empErr) throw empErr;

  let stubs: NgReportStub[] = [];
  if (runs?.length) {
    const byId = new Map(runs.map((r) => [r.id, r]));
    const runIds = runs.map((r) => r.id);
    // Advance and pay-structure columns arrive with later migrations; read without them if absent.
    const advance = 'advance_overtime, advance_other_earnings, advance_recovery';
    let data: unknown[] | null = null;
    let error: { message: string } | null = null;
    for (const cols of [`${STUB_COLUMNS}, ${advance}, earnings_breakdown, ad_hoc_earnings, deduction_details`, `${STUB_COLUMNS}, ${advance}`, STUB_COLUMNS]) {
      ({ data, error } = await supabase.from('pay_stubs').select(cols).in('pay_run_id', runIds) as unknown as { data: unknown[] | null; error: { message: string } | null });
      if (!error) break;
    }
    if (error) throw error;
    stubs = ((data ?? []) as unknown as Array<Record<string, unknown> & { pay_run_id: string }>).map((s) => {
      const run = byId.get(s.pay_run_id)!;
      return { ...s, pay_period_start: run.pay_period_start, pay_period_end: run.pay_period_end, pay_date: run.pay_date, run_status: run.status } as unknown as NgReportStub;
    });
  }
  return { stubs, employees: (emps ?? []) as unknown as NgReportEmployee[] };
}
