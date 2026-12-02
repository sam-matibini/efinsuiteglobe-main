import { describe, expect, it } from 'vitest';
import { periodRegularPay, resolveAdHoc, splitNigeriaRegular } from './nigeriaEarnings';

describe('Nigerian pay structure', () => {
  it('splits regular pay into basic, housing 50%, transport 30%, utility 20% of basic', () => {
    expect(splitNigeriaRegular(75_000)).toEqual({
      basic: 37_500, housing: 18_750, transport: 11_250, utility: 7_500, pensionable: 67_500, total: 75_000,
    });
  });
  it('parts always add up to the total, even with odd amounts', () => {
    const b = splitNigeriaRegular(123_456.79);
    expect(b.basic + b.housing + b.transport + b.utility).toBeCloseTo(123_456.79, 2);
  });
  it('resolves ad hoc pay as % of basic or a fixed amount', () => {
    expect(resolveAdHoc({ mode: 'percent', value: 10 }, 37_500)).toBe(3_750);
    expect(resolveAdHoc({ mode: 'amount', value: 20_000 }, 37_500)).toBe(20_000);
    expect(resolveAdHoc({ mode: 'percent', value: -5 }, 37_500)).toBe(0);
    expect(resolveAdHoc(undefined, 37_500)).toBe(0);
  });
  it('reads the salary on file as package or basic', () => {
    expect(periodRegularPay(900_000, 12)).toBe(75_000);
    expect(periodRegularPay(900_000, 12, 'basic')).toBe(150_000);
  });
});
