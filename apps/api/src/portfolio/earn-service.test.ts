import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { RewardRow } from './earn-repository.ts';
import { rewardType, summarizeRewards } from './earn-service.ts';

const STEEM = 'steem:00000000000000000000000000000000';
const SP = `${STEEM}/nai:000000037`;
const NATIVE = `${STEEM}/slip44:135`;
const SBD = `${STEEM}/nai:000000013`;

const row = (day: string, type: string, assetId: string, delta: bigint, decimals: number, usd: string | null) =>
  ({
    day,
    walletId: 'w',
    chainId: STEEM,
    hash: `virtual-${type}-${day}`,
    counterparty: null,
    assetId,
    delta,
    decimals,
    symbol: assetId === SBD ? 'SBD' : 'VESTS',
    usd,
  }) satisfies RewardRow;

describe('summarizeRewards', () => {
  it('values each day at its price and totals per network and type, power in SP', () => {
    const rows = [
      // 2000 VESTS at 0.0001 USD = 0.20; 1 SBD at 1 USD.
      row('2026-11-01', 'curation', SP, 2_000_000_000n, 6, '0.0001'),
      row('2026-11-02', 'curation', SP, 1_000_000_000n, 6, '0.0002'),
      row('2026-11-02', 'author', SBD, 1000n, 3, '1'),
    ];
    // Today 1 VESTS = 0.0005 STEEM.
    const latest = new Map([
      [SP, decimal('0.0001')],
      [NATIVE, decimal('0.2')],
    ]);
    const result = summarizeRewards(rows, latest, new Map([[STEEM, 'Steem']]));
    expect(result.totalUsd).toBe('1.4');
    expect(result.days).toEqual([
      { day: '2026-11-01', valueUsd: '0.2' },
      { day: '2026-11-02', valueUsd: '1.2' },
    ]);
    expect(result.sources).toEqual([
      {
        mechanism: 'staking',
        chainId: STEEM,
        chainName: 'Steem',
        type: 'author',
        counterparty: null,
        amounts: [{ assetId: SBD, symbol: 'SBD', amount: '1' }],
        valueUsd: '1',
      },
      {
        mechanism: 'staking',
        chainId: STEEM,
        chainName: 'Steem',
        type: 'curation',
        counterparty: null,
        amounts: [{ assetId: SP, symbol: 'SP', amount: '1.5' }],
        valueUsd: '0.4',
      },
    ]);
  });

  it('reads the type from the daily total hash', () => {
    expect(rewardType('virtual-producer-2026-11-01')).toBe('producer');
    expect(rewardType('99DA37A0566D9C4D1ECB2BB15093F561105BFCF91C3D66090B865F18968A2CE5')).toBe('staking');
  });

  it('groups delegation payouts per paying account', () => {
    const payout = (day: string, from: string, raw: bigint) =>
      ({ ...row(day, 'delegation', NATIVE, raw, 3, '0.2'), counterparty: from, symbol: 'STEEM' }) satisfies RewardRow;
    const rows = [payout('2026-11-01', 'cur8', 5000n), payout('2026-11-02', 'cur8', 5000n)];
    const result = summarizeRewards(rows, new Map(), new Map([[STEEM, 'Steem']]));
    expect(result.totalUsd).toBe('2');
    expect(result.byMechanism).toEqual([
      { mechanism: 'staking', valueUsd: '0' },
      { mechanism: 'delegation', valueUsd: '2' },
      { mechanism: 'lending', valueUsd: '0' },
      { mechanism: 'liquidity', valueUsd: '0' },
    ]);
    expect(result.sources).toEqual([
      {
        mechanism: 'delegation',
        chainId: STEEM,
        chainName: 'Steem',
        type: 'delegation',
        counterparty: 'cur8',
        amounts: [{ assetId: NATIVE, symbol: 'STEEM', amount: '10' }],
        valueUsd: '2',
      },
    ]);
  });
});
