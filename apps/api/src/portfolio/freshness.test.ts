import { decimal, XMR } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { freshness, type FreshnessInput } from './freshness.ts';
import type { AssetMeta, Holding } from './valuation.ts';

const ETHEREUM = 'eip155:1';
const ARBITRUM = 'eip155:42161';
const ETH = `${ETHEREUM}/slip44:60`;
const ETH_ARB = `${ARBITRUM}/slip44:60`;
const SCAM = `${ARBITRUM}/erc20:0x000000000000000000000000000000000000dead`;
const NO_PRICE = `${ARBITRUM}/erc20:0x00000000000000000000000000000000000000bb`;
const ONE = 10n ** 18n;
const now = new Date('2026-12-29T12:00:00Z');
const ago = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);

const held = (walletId: string, assetId: string, raw: bigint, ts: Date): Holding => ({
  walletId,
  chainId: assetId.slice(0, assetId.indexOf('/')),
  assetId,
  raw,
  decimals: 18,
  ts,
});
const spam: AssetMeta = { symbol: 'VISIT', name: null, logoUrl: null, spam: true };

const read = (holdings: Holding[], more: Partial<FreshnessInput> = {}) =>
  freshness({
    holdings,
    readings: holdings.map((h) => ({ chainId: h.chainId, readAt: h.ts })),
    prices: new Map([ETH, ETH_ARB, SCAM, XMR].map((id) => [id, decimal('2000')])),
    meta: new Map([[SCAM, spam]]),
    chainNames: new Map([[ARBITRUM, 'Arbitrum One']]),
    now,
    ...more,
  });

describe('freshness', () => {
  it('is the oldest reading of the networks with funds, over every wallet', () => {
    const result = read([held('a', ETH, ONE, ago(10)), held('b', ETH, ONE, ago(50)), held('a', ETH_ARB, ONE, ago(20))]);
    expect(result).toEqual({ asOf: ago(50), late: [] });
  });

  it('leaves out manual entries, spam, tokens without a price and dust', () => {
    const old = ago(20 * 24 * 60);
    const result = read([
      held('a', ETH, ONE, ago(10)),
      held('manual', XMR, ONE, old),
      held('a', SCAM, ONE, old),
      held('a', NO_PRICE, ONE, old),
      held('b', ETH_ARB, 10n ** 12n, old), // 0.2 cents
    ]);
    expect(result).toEqual({ asOf: ago(10), late: [] });
  });

  it('names the networks with funds not read for over three hours, the oldest first', () => {
    const result = read([
      held('a', ETH, ONE, ago(181)),
      held('a', ETH_ARB, ONE, ago(300)),
      held('b', ETH, ONE, ago(5)),
    ]);
    expect(result.late).toEqual([
      { chainId: ARBITRUM, name: 'Arbitrum One', since: ago(300) },
      { chainId: ETHEREUM, name: ETHEREUM, since: ago(181) },
    ]);
    expect(read([held('a', ETH, ONE, ago(180))]).late).toEqual([]);
  });

  it('without funds is the latest reading of any network, and knows none for manual entries alone', () => {
    const readings = [
      { chainId: ETHEREUM, readAt: ago(1200) },
      { chainId: ARBITRUM, readAt: ago(30) },
    ];
    expect(read([], { readings })).toEqual({ asOf: ago(30), late: [] });
    expect(read([held('manual', XMR, ONE, ago(9000))])).toEqual({ asOf: null, late: [] });
    expect(read([])).toEqual({ asOf: null, late: [] });
  });
});
