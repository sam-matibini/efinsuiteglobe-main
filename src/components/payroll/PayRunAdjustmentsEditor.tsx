/**
 * One employee's ad hoc earnings and deductions for a Nigerian pay run.
 *
 * Earnings are always taxable (PAYE) and can be flagged pensionable.
 * Deductions (salary advance, overtime (OT) recovery, staff loan,
 * cooperative, union dues, fines, other) are taken from net pay after PAYE
 * and pension. Each is a naira amount or a percentage of basic pay.
 */
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { AdHocInput } from '@/lib/payroll/nigeriaEarnings';
import type { RunDeductionInput, RunEarningInput } from '@/lib/payroll/nigeriaPayRunAmounts';
import { deductionTypeLabel, OTHER_DEDUCTION_TYPES, type OtherDeductionType, type OtherDeduction } from '@/lib/payroll/payStructure';

interface Props {
  employeeName: string;
  disabled?: boolean;
  earnings: RunEarningInput[];
  deductions: RunDeductionInput[];
  /** Recurring deductions set on the employee (shown for information). */
  recurring: OtherDeduction[];
  periodBasic: number;
  format: (n: number) => string;
  onChange: (next: { extraEarnings: RunEarningInput[]; deductions: RunDeductionInput[] }) => void;
}

const newId = () => Math.random().toString(36).slice(2, 10);

function AmountInput({ value, onChange, basic, format }: { value: AdHocInput; onChange: (v: AdHocInput) => void; basic: number; format: (n: number) => string }) {
  return (
    <div className="flex items-center gap-1">
      <Input
        type="number"
        min="0"
        step={value.mode === 'percent' ? '0.5' : '100'}
        value={value.value || ''}
        placeholder="0"
        onChange={(e) => onChange({ ...value, value: parseFloat(e.target.value) || 0 })}
        className="h-8 w-24 text-right"
        aria-label="Amount"
      />
      <Select value={value.mode} onValueChange={(m) => onChange({ ...value, mode: m as AdHocInput['mode'] })}>
        <SelectTrigger className="h-8 w-[52px] px-2 text-xs" aria-label="Amount or percent of basic">
          <span>{value.mode === 'percent' ? '%' : '₦'}</span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="amount">₦ amount</SelectItem>
          <SelectItem value="percent">% of basic</SelectItem>
        </SelectContent>
      </Select>
      {value.mode === 'percent' && value.value > 0 && (
        <span className="w-20 text-[11px] text-muted-foreground">= ₦{format((basic * value.value) / 100)}</span>
      )}
    </div>
  );
}

export function PayRunAdjustmentsEditor({ employeeName, disabled, earnings, deductions, recurring, periodBasic, format, onChange }: Props) {
  const resolve = (v: AdHocInput) => (v.value > 0 ? (v.mode === 'percent' ? (periodBasic * v.value) / 100 : v.value) : 0);
  const earnTotal = earnings.reduce((s, e) => s + resolve(e.input), 0);
  const dedTotal = deductions.reduce((s, d) => s + resolve(d.input), 0) + recurring.reduce((s, d) => s + d.amount, 0);
  const setEarn = (list: RunEarningInput[]) => onChange({ extraEarnings: list, deductions });
  const setDed = (list: RunDeductionInput[]) => onChange({ extraEarnings: earnings, deductions: list });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs tabular-nums" disabled={disabled}>
          {earnTotal || dedTotal ? (
            <span className="flex flex-col items-end leading-tight">
              {earnTotal > 0 && <span className="text-emerald-700">+{format(earnTotal)}</span>}
              {dedTotal > 0 && <span className="text-red-700">−{format(dedTotal)}</span>}
            </span>
          ) : (
            <><SlidersHorizontal className="h-3.5 w-3.5" /> Add</>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[560px] space-y-4" align="end">
        <div>
          <p className="text-sm font-semibold">{employeeName}</p>
          <p className="text-xs text-muted-foreground">Basic this period: ₦{format(periodBasic)}</p>
        </div>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Other ad hoc earnings</p>
              <p className="text-xs text-muted-foreground">Taxed under PAYE. Tick “Pensionable” to also deduct 8% pension (10% employer).</p>
            </div>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => setEarn([...earnings, { id: newId(), label: '', input: { mode: 'amount', value: 0 }, pensionable: false }])}>
              <Plus className="h-3.5 w-3.5" /> Earning
            </Button>
          </div>
          {earnings.length === 0 && <p className="text-xs italic text-muted-foreground">None. E.g. hazard allowance, special duty, arrears, leave allowance.</p>}
          {earnings.map((e, i) => (
            <div key={e.id} className="flex items-center gap-2">
              <Input
                value={e.label}
                placeholder="Description"
                className="h-8 flex-1"
                onChange={(ev) => setEarn(earnings.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)))}
                aria-label="Earning description"
              />
              <AmountInput value={e.input} basic={periodBasic} format={format} onChange={(v) => setEarn(earnings.map((x, j) => (j === i ? { ...x, input: v } : x)))} />
              <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                <Checkbox checked={e.pensionable} onCheckedChange={(c) => setEarn(earnings.map((x, j) => (j === i ? { ...x, pensionable: !!c } : x)))} />
                Pensionable
              </label>
              <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove earning" onClick={() => setEarn(earnings.filter((_, j) => j !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">Deductions this run</p>
              <p className="text-xs text-muted-foreground">Taken from net pay after PAYE and pension. Advances recorded under Payroll Advances are recovered automatically.</p>
            </div>
            <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => setDed([...deductions, { id: newId(), type: 'salary_advance', input: { mode: 'amount', value: 0 } }])}>
              <Plus className="h-3.5 w-3.5" /> Deduction
            </Button>
          </div>
          {recurring.map((d, i) => (
            <div key={`r${i}`} className="flex items-center justify-between rounded bg-muted/50 px-2 py-1 text-xs">
              <span>{d.label} <span className="text-muted-foreground">(every period, set on the employee)</span></span>
              <span className="tabular-nums">₦{format(d.amount)}</span>
            </div>
          ))}
          {deductions.length === 0 && recurring.length === 0 && <p className="text-xs italic text-muted-foreground">None.</p>}
          {deductions.map((d, i) => (
            <div key={d.id} className="flex items-center gap-2">
              <Select value={d.type} onValueChange={(t) => setDed(deductions.map((x, j) => (j === i ? { ...x, type: t as OtherDeductionType } : x)))}>
                <SelectTrigger className="h-8 w-44 text-xs" aria-label="Deduction type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OTHER_DEDUCTION_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input
                value={d.label ?? ''}
                placeholder={deductionTypeLabel(d.type)}
                className="h-8 flex-1"
                onChange={(ev) => setDed(deductions.map((x, j) => (j === i ? { ...x, label: ev.target.value } : x)))}
                aria-label="Deduction description"
              />
              <AmountInput value={d.input} basic={periodBasic} format={format} onChange={(v) => setDed(deductions.map((x, j) => (j === i ? { ...x, input: v } : x)))} />
              <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remove deduction" onClick={() => setDed(deductions.filter((_, j) => j !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </section>
      </PopoverContent>
    </Popover>
  );
}
