import { amount, decimal } from '@defigents/core';
import { SOL, splToken } from '@defigents/solana';
import { describe, expect, it } from 'vitest';
import { averageRate, poolPosition, yearOf, yearOfDailyRate, type PoolShare } from './pool-position.ts';

const USDC = splToken('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const sol = (raw: bigint) => ({ assetId: SOL, amount: amount(raw, 9) });
const usdc = (raw: bigint) => ({ assetId: USDC, amount: amount(raw, 6) });
const share = (over: Partial<PoolShare>): PoolShare => ({ inRange: true, holds: [], unclaimed: [], ...over });
const pool = (shares: readonly PoolShare[], symbols: readonly (string | undefined)[] = ['SOL', 'USDC']) =>
  poolPosition({ dex: 'Orca', protocol: 'orca-dex', pool: 'P', symbols, shares, apr: decimal('12.5') });

describe('poolPosition', () => {
  it('adds up what a wallet has in a pool, apart what is out of range', () => {
    const [position] = pool([
      share({ holds: [sol(1n), usdc(2n)], unclaimed: [usdc(5n)] }),
      share({ holds: [sol(10n), usdc(20n)], unclaimed: [usdc(6n), sol(0n)] }),
      share({ inRange: false, holds: [sol(100n), usdc(0n)] }),
    ]);
    expect(position).toMatchObject({
      key: 'orca-dex/P',
      kind: 'liquidity',
      protocol: 'orca-dex',
      label: 'Orca SOL-USDC (1 of 3 out of range)',
    });
    expect(position?.lines).toEqual([
      { role: 'supplied', ...sol(11n), apr: '12.5' },
      { role: 'supplied', ...usdc(22n), apr: '12.5' },
      { role: 'supplied', ...sol(100n), apr: '0' },
      { role: 'unclaimed', ...usdc(11n) },
    ]);
  });

  it('does not show a pool with nothing left in it, nor count the empty shares', () => {
    expect(pool([share({ holds: [sol(0n)] })])).toEqual([]);
    const [position] = pool([share({ inRange: false, holds: [sol(1n)] }), share({ holds: [sol(0n)] })]);
    expect(position?.label).toBe('Orca SOL-USDC (out of range)');
  });

  it('does not call out of range what was already taken out, with its fees left behind', () => {
    const emptied = share({ inRange: false, unclaimed: [usdc(5n)] });
    expect(pool([emptied]).at(0)?.label).toBe('Orca SOL-USDC');
    expect(pool([emptied, share({ holds: [sol(1n)] })]).at(0)?.label).toBe('Orca SOL-USDC');
    expect(pool([emptied, share({ inRange: false, holds: [sol(1n)] })]).at(0)?.label).toBe(
      'Orca SOL-USDC (out of range)',
    );
  });

  it('names a pool as well as it can', () => {
    expect(pool([share({ holds: [sol(1n)] })], []).at(0)?.label).toBe('Orca pool');
    expect(pool([share({ holds: [sol(1n)] })], ['SOL', undefined]).at(0)?.label).toBe('Orca SOL');
  });
});

describe('rates of a pool', () => {
  it('takes the last day as the pace of a year, without compounding', () => {
    // 100 dollars a day on 73,000: half a percent of it every 3.65 days.
    expect(yearOf(decimal('100'), decimal('73000'))).toBe('50');
    expect(yearOfDailyRate(decimal('0.1'))).toBe('36.5');
    expect(yearOf(decimal('100'), decimal('0'))).toBeUndefined();
  });

  it('weighs the rates by value', () => {
    const parts = [
      { value: decimal('300'), rate: decimal('1') },
      { value: decimal('100'), rate: decimal('5') },
    ];
    expect(averageRate(parts)).toBe('2');
    expect(averageRate([])).toBeUndefined();
  });
});
