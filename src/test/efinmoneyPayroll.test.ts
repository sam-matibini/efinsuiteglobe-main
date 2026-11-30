import { describe, expect, it } from 'vitest';
import {
  buildPayrollLines,
  countryRule,
  localBatchStatus,
  localItemStatus,
  normalizePhone,
} from '../../supabase/functions/_shared/efinmoney-payroll';

describe('eFinMoney payroll line mapping', () => {
  it('recognises country names, ISO-2 codes and unsupported countries', () => {
    expect(countryRule('Nigeria')?.code).toBe('NG');
    expect(countryRule('gh')?.currency).toBe('GHS');
    expect(countryRule('Canada')).toBeNull();
  });

  it('normalises local phone numbers to international format', () => {
    expect(normalizePhone('0241234567', 'GH')).toBe('+233241234567');
    expect(normalizePhone('+254712345678', 'KE')).toBe('+254712345678');
    expect(normalizePhone('not-a-phone', 'UG')).toBeNull();
  });

  it('builds a valid Nigerian bank line', () => {
    const { lines, problems } = buildPayrollLines([{
      id: 'stub-1',
      amount: 450000,
      country: 'NG',
      payout_method: 'bank',
      bank_code: '058',
      bank_name: 'GTBank',
      employee: {
        first_name: 'Ada', last_name: 'Obi', employee_number: 'EMP-17',
        bank_account: '0123456789',
      },
    }]);
    expect(problems).toEqual([]);
    expect(lines[0]).toMatchObject({
      reference: 'stub-1',
      employee_name: 'Ada Obi',
      employee_ref: 'EMP-17',
      amount: 450000,
      country: 'NG',
      method: 'bank',
      account_number: '0123456789',
      bank_code: '058',
    });
  });

  it('reports every invalid line at once and stores nothing', () => {
    const { lines, problems } = buildPayrollLines([
      { id: 'bad-bank', amount: 100, country: 'NG', payout_method: 'bank', employee: { bank_account: '123' } },
      { id: 'bad-network', amount: 100, country: 'UG', payout_method: 'mobile_money', mobile_network: 'mpesa', payout_phone: '+256772123456' },
    ]);
    expect(lines).toHaveLength(2);
    expect(problems.some((p) => p.includes('NUBAN'))).toBe(true);
    expect(problems.some((p) => p.includes('bank_code'))).toBe(true);
    expect(problems.some((p) => p.includes('mtn_mobile, airtel_money'))).toBe(true);
  });

  it('translates partner batch and item statuses to local statuses', () => {
    expect(localBatchStatus('awaiting_approval')).toBe('processing');
    expect(localBatchStatus('partially_completed')).toBe('partial');
    expect(localBatchStatus('rejected')).toBe('cancelled');
    expect(localBatchStatus('nonsense')).toBeNull();
    expect(localItemStatus('paid')).toBe('completed');
    expect(localItemStatus('failed')).toBe('failed');
  });
});
