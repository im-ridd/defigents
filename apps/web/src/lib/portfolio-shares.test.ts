import { describe, expect, it } from 'vitest';
import { sharesOf, type Holding } from './portfolio-shares.ts';

const holdings = (...values: number[]): Holding[] =>
  values.map((v, i) => ({ key: String(i), label: `Wallet ${String(i)}`, valueUsd: String(v) }));

describe('the parts of the portfolio', () => {
  it('names the largest and puts the others together', () => {
    const { rows, largest, rest } = sharesOf(holdings(10, 50, 20, 15, 5), 2);
    expect(rows.map((r) => r.valueUsd)).toEqual([50, 20, 15, 10, 5]);
    expect(largest.map((r) => r.share)).toEqual([50, 20]);
    expect(rest).toMatchObject({ label: '3 more', valueUsd: 30, share: 30 });
  });

  it('names a last one instead of writing "1 more"', () => {
    const { largest, rest } = sharesOf(holdings(3, 2, 1), 2);
    expect(largest).toHaveLength(3);
    expect(rest).toBeUndefined();
  });

  it('has no shares of nothing', () => {
    expect(sharesOf(holdings(0, 0), 5).rows.map((r) => r.share)).toEqual([0, 0]);
  });
});
