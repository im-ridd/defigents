import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { POWER_UNITS } from './power-units.ts';
import { valueHistory, valuePortfolio, type AssetMeta, type Holding } from './valuation.ts';

const ETH = 'eip155:1/slip44:60';
const ETH_ARB = 'eip155:42161/slip44:60';
const SCAM = 'eip155:1/erc20:0x000000000000000000000000000000000000dead';
const NEW_TOKEN = 'eip155:1/erc20:0x00000000000000000000000000000000000000aa';
const AIRDROP = 'eip155:1/erc20:0x00000000000000000000000000000000000000bb';
const SOL = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501';
const ts = new Date('2026-11-30T12:00:00Z');

const holding = (walletId: string, chainId: string, assetId: string, raw: bigint, decimals = 18): Holding => ({
  walletId,
  chainId,
  assetId,
  raw,
  decimals,
  ts,
});

const meta = (symbol: string, spam: boolean | null = null): AssetMeta => ({ symbol, name: null, logoUrl: null, spam });

const input = {
  holdings: [
    holding('w1', 'eip155:1', ETH, 1_500_000_000_000_000_000n),
    holding('w2', 'eip155:1', ETH, 500_000_000_000_000_000n),
    holding('w1', 'eip155:42161', ETH_ARB, 1_000_000_000_000_000n),
    holding('w1', 'eip155:1', SCAM, 1_000_000_000_000_000_000n),
    holding('w2', 'eip155:1', NEW_TOKEN, 7n, 0),
    holding('w2', 'eip155:1', AIRDROP, 1_000n, 0),
    holding('w2', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', SOL, 5_000_000_000n, 9),
  ],
  prices: new Map([
    [ETH, decimal('3000.125')],
    [ETH_ARB, decimal('3000.125')],
    [SCAM, decimal('1000000')],
    [AIRDROP, decimal('5')],
  ]),
  meta: new Map([
    [ETH, meta('ETH', false)],
    [ETH_ARB, meta('ETH')],
    [SCAM, meta('SCAM', true)],
    [AIRDROP, meta('Claim rewards at https://scam.example')],
  ]),
  chainNames: new Map([
    ['eip155:1', 'Ethereum'],
    ['eip155:42161', 'Arbitrum One'],
  ]),
  wallets: new Map([
    ['w1', 'Principale'],
    ['w2', 'Hot'],
  ]),
};

describe('valuePortfolio', () => {
  it('values holdings exactly, sums per asset, chain and wallet, and hides spam', () => {
    const result = valuePortfolio({ ...input, includeHidden: false });
    // 2 ETH × 3000.125 = 6000.25; 0.001 ETH × 3000.125 = 3.000125.
    expect(result.totalUsd).toBe('6003.25');
    expect(result.byChain).toEqual([
      { chainId: 'eip155:1', name: 'Ethereum', valueUsd: '6000.25' },
      { chainId: 'eip155:42161', name: 'Arbitrum One', valueUsd: '3' },
    ]);
    expect(result.byWallet).toEqual([
      { walletId: 'w1', label: 'Principale', valueUsd: '4503.19' },
      { walletId: 'w2', label: 'Hot', valueUsd: '1500.06' },
    ]);
    const eth = result.assets.find((a) => a.assetId === ETH);
    expect(eth).toMatchObject({ amount: '2', decimals: 18, valueUsd: '6000.25', symbol: 'ETH' });
    expect(eth?.wallets).toEqual([
      { walletId: 'w1', amount: '1.5', valueUsd: '4500.1875' },
      { walletId: 'w2', amount: '0.5', valueUsd: '1500.0625' },
    ]);
    // A provider verdict (SCAM) and the heuristic (AIRDROP, priced but never counted).
    expect(result.hidden).toEqual({ spam: 2, unpriced: 1 });
    // Native coins stay listed while their price is missing.
    expect(result.unpriced).toBe(1);
    expect(result.assets.map((a) => a.assetId)).toEqual([ETH, ETH_ARB, SOL]);
  });

  it('lists hidden assets when asked, still outside the totals', () => {
    const result = valuePortfolio({ ...input, includeHidden: true });
    expect(result.totalUsd).toBe('6003.25');
    expect(result.hidden).toEqual({ spam: 2, unpriced: 1 });
    expect(result.assets[0]).toMatchObject({ assetId: SCAM, spam: true });
    expect(result.assets.find((a) => a.assetId === NEW_TOKEN)).toMatchObject({ spam: false, valueUsd: null });
  });
});

describe('day change', () => {
  it("is what the price did to today's amount since a day ago", () => {
    const result = valuePortfolio({
      ...input,
      includeHidden: false,
      pricesDayAgo: new Map([[ETH, decimal('3100.125')]]),
    });
    // 2 ETH on Ethereum: 3000.125 now, 3100.125 a day ago: -200 USD (Arbitrum's ETH has no price of then).
    expect(result.assets.find((a) => a.assetId === ETH)?.change24hUsd).toBe('-200');
    expect(result.coins.find((c) => c.symbol === 'ETH')).toMatchObject({ change24hUsd: '-200' });
  });
});

describe('valueHistory', () => {
  const buckets = [0, 1, 2, 3].map((d) => new Date(Date.UTC(2026, 10, 27 + d)));
  const balance = (raw: bigint) => [{ assetId: ETH, raw, decimals: 18 }];

  it('carries states and prices forward and starts at the first known state', () => {
    const points = valueHistory({
      buckets,
      states: [
        { walletId: 'w1', chainId: 'eip155:1', bucket: 1, balances: balance(1_000_000_000_000_000_000n) },
        { walletId: 'w1', chainId: 'eip155:1', bucket: 3, balances: balance(2_000_000_000_000_000_000n) },
      ],
      prices: [
        { assetId: ETH, bucket: -1, usd: decimal('100') },
        { assetId: ETH, bucket: 2, usd: decimal('150') },
      ],
      spam: new Set(),
    });
    expect(points).toEqual([
      { index: 1, totalUsd: '100' },
      { index: 2, totalUsd: '150' },
      { index: 3, totalUsd: '300' },
    ]);
  });

  it('leaves spam out of the totals', () => {
    const points = valueHistory({
      buckets,
      states: [{ walletId: 'w1', chainId: 'eip155:1', bucket: -1, balances: balance(1_000_000_000_000_000_000n) }],
      prices: [{ assetId: ETH, bucket: -1, usd: decimal('100') }],
      spam: new Set([ETH]),
    });
    expect(points.map((p) => p.totalUsd)).toEqual(['0', '0', '0', '0']);
  });
});

describe('power shown in its native coin', () => {
  it('converts VESTS to STEEM at the ratio of their prices, the value unchanged', () => {
    const power = 'steem:00000000000000000000000000000000/nai:000000037';
    const steem = 'steem:00000000000000000000000000000000/slip44:135';
    const result = valuePortfolio({
      holdings: [holding('w1', 'steem:00000000000000000000000000000000', power, 2_000_000_000_000n, 6)],
      // 1 VESTS = 0.0005 STEEM.
      prices: new Map([
        [power, decimal('0.0001')],
        [steem, decimal('0.2')],
      ]),
      meta: new Map([[power, meta('VESTS')]]),
      chainNames: new Map(),
      wallets: new Map([['w1', 'Main']]),
      includeHidden: false,
      units: POWER_UNITS,
    });
    // Shown in another unit: its decimals are not the amount's.
    expect(result.assets[0]).toMatchObject({
      symbol: 'SP',
      amount: '1000',
      decimals: null,
      priceUsd: '0.2',
      valueUsd: '200',
    });
    expect(result.assets[0]?.wallets[0]?.amount).toBe('1000');
  });
});
