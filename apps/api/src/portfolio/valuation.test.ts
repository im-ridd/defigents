import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { valueHistory, valuePortfolio, type AssetMeta, type Holding } from './valuation.ts';

const ETH = 'eip155:1/slip44:60';
const ETH_ARB = 'eip155:42161/slip44:60';
const SCAM = 'eip155:1/erc20:0x000000000000000000000000000000000000dead';
const NEW_TOKEN = 'eip155:1/erc20:0x00000000000000000000000000000000000000aa';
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
  ],
  prices: new Map([
    [ETH, decimal('3000.125')],
    [ETH_ARB, decimal('3000.125')],
    [SCAM, decimal('1000000')],
  ]),
  meta: new Map([
    [ETH, meta('ETH', false)],
    [ETH_ARB, meta('ETH')],
    [SCAM, meta('SCAM', true)],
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
    const result = valuePortfolio({ ...input, includeSpam: false });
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
    expect(eth).toMatchObject({ amount: '2', valueUsd: '6000.25', symbol: 'ETH' });
    expect(eth?.wallets).toEqual([
      { walletId: 'w1', amount: '1.5', valueUsd: '4500.1875' },
      { walletId: 'w2', amount: '0.5', valueUsd: '1500.0625' },
    ]);
    expect(result.hiddenSpam).toBe(1);
    expect(result.unpriced).toBe(1);
    expect(result.assets.at(-1)?.assetId).toBe(NEW_TOKEN);
  });

  it('shows spam when asked', () => {
    const result = valuePortfolio({ ...input, includeSpam: true });
    expect(result.hiddenSpam).toBe(0);
    expect(result.assets[0]?.assetId).toBe(SCAM);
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
