import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { delegationApr, delegationIncome, incomeKey } from './delegation-apr.ts';
import type { RewardRow } from './earn-repository.ts';

const STEEM = 'steem:00000000000000000000000000000000';
const NATIVE = `${STEEM}/slip44:135`;
const SBD = `${STEEM}/nai:000000013`;
const NOW = new Date('2026-12-01T12:00:00Z');

const payout = (day: string, assetId: string, raw: bigint, overrides: Partial<RewardRow> = {}): RewardRow => ({
  day,
  walletId: 'w',
  chainId: STEEM,
  hash: `virtual-delegation-${day}`,
  counterparty: 'cur8',
  assetId,
  delta: raw,
  decimals: 3,
  symbol: null,
  usd: null,
  ...overrides,
});

describe('delegationIncome', () => {
  const prices = new Map([
    [NATIVE, decimal('0.2')],
    [SBD, decimal('1')],
  ]);

  it('values payouts at today prices and caps the days at the window', () => {
    const rows = [payout('2026-11-01', NATIVE, 10_000n), payout('2026-11-20', SBD, 500n)];
    const income = delegationIncome(rows, prices, NOW).get(incomeKey('w', STEEM, 'cur8'));
    // 10 STEEM × 0.2 + 0.5 SBD × 1 = 2.5; the first payout is 30+ days old.
    expect(income).toEqual({ usd: '2.5', days: 30 });
  });

  it('counts fewer days when payouts started later, and skips other rows', () => {
    const rows = [
      payout('2026-11-21', NATIVE, 1000n),
      payout('2026-11-22', NATIVE, 1000n, { hash: 'virtual-interest-2026-11-22' }),
      payout('2026-11-22', NATIVE, 1000n, { counterparty: null }),
    ];
    expect(delegationIncome(rows, prices, NOW).get(incomeKey('w', STEEM, 'cur8'))).toEqual({ usd: '0.2', days: 11 });
  });
});

describe('delegationApr', () => {
  it('scales the window income to a year, in percent', () => {
    // $10 in 30 days on $1000 delegated: 10 × 365 / 30 / 1000 = 12.17%.
    expect(delegationApr({ usd: decimal('10'), days: 30 }, decimal('1000'))).toBe('12.17');
  });

  it('is unknown with too few days, no income or nothing delegated', () => {
    expect(delegationApr({ usd: decimal('1'), days: 3 }, decimal('100'))).toBeNull();
    expect(delegationApr(undefined, decimal('100'))).toBeNull();
    expect(delegationApr({ usd: decimal('1'), days: 30 }, decimal('0'))).toBeNull();
    expect(delegationApr({ usd: decimal('1'), days: 30 }, null)).toBeNull();
  });
});
