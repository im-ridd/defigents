import type { CoinHolding } from '@defigents/api-contract';
import { decimal, type DecimalString } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { profitAndLoss, type PnlInput } from './pnl.ts';
import type { LedgerRow } from './pnl-repository.ts';

const ETH = 'eip155:1/slip44:60';
const USDC = 'eip155:1/erc20:usdc';
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const OWN = '0xown';

const row = (hash: string, day: number, kind: string, moves: [string, string][], extra: Partial<LedgerRow> = {}) =>
  moves.map(([assetId, delta]): LedgerRow => ({
    walletId: 'w',
    chainId: 'eip155:1',
    hash,
    ts: new Date(T0 + day * DAY),
    kind,
    counterparty: '0xsomeone',
    fee: null,
    feeAssetId: ETH,
    assetId,
    delta,
    ...extra,
  }));

const coin = (key: string, assetId: string, amount: string, valueUsd: string): CoinHolding => ({
  key,
  name: key,
  symbol: key.toUpperCase(),
  logoUrl: null,
  spam: false,
  amount,
  priceUsd: null,
  valueUsd,
  change24hUsd: null,
  change24hPct: null,
  assetIds: [assetId],
  chainIds: ['eip155:1'],
});

/** ETH at 100 on day 0, 200 on day 1, 300 from day 2; USDC at 1; a euro at 1.25 dollars. */
function input(rows: LedgerRow[], extra: Partial<PnlInput> = {}): PnlInput {
  const ethPrice = (at: Date): DecimalString => {
    const day = Math.floor((at.getTime() - T0) / DAY);
    const byDay = ['100', '200'];
    return decimal(byDay[Math.max(day, 0)] ?? '300');
  };
  return {
    rows,
    ownAddresses: new Set([OWN]),
    decimals: new Map([
      [ETH, 0],
      [USDC, 0],
    ]),
    tracked: new Set([ETH, USDC]),
    priceAt: (assetId, at) => (assetId === ETH ? ethPrice(at) : decimal('1')),
    rateAt: (unit) => (unit === 'eur' ? decimal('1.25') : undefined),
    held: new Map(),
    firstSeen: new Map(),
    coins: [],
    ratesNow: { eur: decimal('1.25'), btc: null },
    ...extra,
  };
}

describe('profitAndLoss', () => {
  it('buys, a swap that realizes, and a transfer between own wallets that changes nothing', () => {
    const rows = [
      ...row('a', 0, 'receive', [[ETH, '2']]),
      // One ETH swapped for 200 USDC on day 1: 200 − 100 realized.
      ...row('b', 1, 'swap', [
        [ETH, '-1'],
        [USDC, '200'],
      ]),
      ...row('c', 1, 'send', [[USDC, '-50']], { counterparty: OWN }),
    ];
    const result = profitAndLoss(
      input(rows, {
        held: new Map([
          [ETH, { raw: 1n, decimals: 0 }],
          [USDC, { raw: 200n, decimals: 0 }],
        ]),
        coins: [coin('ethereum', ETH, '1', '300'), coin('usd-coin', USDC, '200', '200')],
      }),
    );
    const eth = result.coins.find((c) => c.key === 'ethereum');
    expect(eth).toMatchObject({
      value: { usd: '300', eur: '240' },
      cost: { usd: '100', eur: '80' },
      unrealized: { usd: '200', eur: '160' },
      realized: { usd: '100', eur: '80' },
      averagePrice: { usd: '100' },
      partial: false,
      since: null,
    });
    // The 50 USDC sent to an own wallet are still held: their cost stays.
    expect(result.coins.find((c) => c.key === 'usd-coin')).toMatchObject({
      cost: { usd: '200' },
      unrealized: { usd: '0' },
    });
    expect(result.total).toMatchObject({ value: { usd: '500' }, unrealized: { usd: '200' }, realized: { usd: '100' } });
  });

  it('gives coins held beyond the history the price of the first day they were seen', () => {
    const result = profitAndLoss(
      input([], {
        held: new Map([[ETH, { raw: 3n, decimals: 0 }]]),
        firstSeen: new Map([[ETH, new Date(T0 + DAY)]]),
        coins: [coin('ethereum', ETH, '3', '900')],
      }),
    );
    expect(result.coins[0]).toMatchObject({
      cost: { usd: '600' },
      unrealized: { usd: '300' },
      since: new Date(T0 + DAY).toISOString(),
      sinceShare: '100',
    });
  });

  it('does not mention dust the history does not explain (staking rewards paid without a transaction)', () => {
    const result = profitAndLoss(
      input(row('a', 0, 'receive', [[ETH, '1000']]), {
        held: new Map([[ETH, { raw: 1001n, decimals: 0 }]]),
        firstSeen: new Map([[ETH, new Date(T0 + DAY)]]),
        coins: [coin('ethereum', ETH, '1001', '300300')],
      }),
    );
    // 1,000 bought at 100 and the extra one at 200: the cost counts it, the label does not.
    expect(result.coins[0]).toMatchObject({ cost: { usd: '100200' }, since: null, sinceShare: null, partial: false });
  });

  it('keeps the cost of a fee on the coins left', () => {
    const rows = [
      ...row('a', 0, 'receive', [[ETH, '3']]),
      // A failed transaction: only its fee, one ETH (0 decimals keep the numbers round).
      { ...row('f', 1, 'failed', [[ETH, '0']])[0], assetId: null, delta: null, fee: '1' } as LedgerRow,
    ];
    const result = profitAndLoss(
      input(rows, { held: new Map([[ETH, { raw: 2n, decimals: 0 }]]), coins: [coin('ethereum', ETH, '2', '600')] }),
    );
    // Three ETH cost 300; two are left, still costing 300.
    expect(result.coins[0]).toMatchObject({ cost: { usd: '300' }, averagePrice: { usd: '150' } });
  });

  it('costs rewards their value on arrival', () => {
    const result = profitAndLoss(
      input(row('r', 0, 'reward', [[ETH, '1']]), {
        held: new Map([[ETH, { raw: 1n, decimals: 0 }]]),
        coins: [coin('ethereum', ETH, '1', '300')],
      }),
    );
    expect(result.coins[0]).toMatchObject({ cost: { usd: '100' }, unrealized: { usd: '200' } });
  });
});
