import {
  decimal,
  EUR_REFERENCE,
  nativeAssetId,
  evmChainId,
  type AssetId,
  type DailyPriceRequest,
  type Price,
  type PriceHistoryProvider,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { PriceHistoryStore } from '../price-history-store.ts';
import { backfillPrices } from './price-backfill.ts';

const DAY = 86_400_000;
const ETH = nativeAssetId(evmChainId(1), 60);
const BNB = nativeAssetId(evmChainId(56), 714);
const day = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

class MemoryStore implements PriceHistoryStore {
  readonly prices: Price[] = [];
  readonly starts: Map<AssetId, Date>;
  readonly today: Date;
  /** Priced today without having moved (the reference assets). */
  readonly pricedToo: readonly AssetId[];

  constructor(starts: Map<AssetId, Date>, today: Date, pricedToo: readonly AssetId[] = []) {
    this.starts = starts;
    this.today = today;
    this.pricedToo = pricedToo;
  }

  assetStarts(): Promise<Map<AssetId, Date>> {
    return Promise.resolve(new Map(this.starts));
  }

  earliestPrices(assets: readonly AssetId[]): Promise<Map<AssetId, Date>> {
    const out = new Map<AssetId, Date>();
    for (const asset of assets) {
      // Assets never priced are absent.
      if (!this.starts.has(asset) && !this.pricedToo.includes(asset)) continue;
      const times = this.prices.filter((p) => p.assetId === asset).map((p) => p.provenance.fetchedAt.getTime());
      // Every asset priced today has at least today's price.
      out.set(asset, new Date(Math.min(this.today.getTime(), ...times)));
    }
    return Promise.resolve(out);
  }

  savePrices(prices: readonly Price[]): Promise<void> {
    this.prices.push(...prices);
    return Promise.resolve();
  }
}

/** Knows prices from `since` on, `maxDays` per request. */
function provider(since: Date, maxDays: number): PriceHistoryProvider & { requests: DailyPriceRequest[] } {
  const requests: DailyPriceRequest[] = [];
  return {
    id: 'fake-history',
    maxDays,
    requests,
    supportsChain: () => true,
    getDailyPrices: (request) => {
      requests.push(request);
      const out: Price[] = [];
      for (let i = 0; i < request.days; i++) {
        const at = new Date(request.from.getTime() + i * DAY);
        if (at >= since)
          out.push({ assetId: request.asset, usd: decimal('1'), provenance: { source: 'fake', fetchedAt: at } });
      }
      return Promise.resolve(out);
    },
  };
}

describe('backfillPrices', () => {
  it('fills each gap from the first movement to the oldest price, newest first, in requests of maxDays', async () => {
    const store = new MemoryStore(new Map([[ETH, new Date('2026-01-10T15:00:00Z')]]), day('2026-02-01'));
    const fake = provider(day('2020-01-01'), 10);
    const saved = await backfillPrices({ store, providers: [fake], asked: new Set() });
    expect(saved).toBe(22);
    expect(fake.requests.map((r) => r.from.toISOString().slice(0, 10))).toEqual([
      '2026-01-22',
      '2026-01-12',
      '2026-01-10',
    ]);
    const days = store.prices.map((p) => p.provenance.fetchedAt.getTime());
    expect(Math.min(...days)).toBe(day('2026-01-10').getTime());
    expect(new Set(days).size).toBe(22);
  });

  it('fills the euro and bitcoin references back to the oldest movement of any asset', async () => {
    const store = new MemoryStore(new Map([[ETH, day('2026-01-10')]]), day('2026-01-20'), [EUR_REFERENCE]);
    const fake = provider(day('2020-01-01'), 100);
    expect(await backfillPrices({ store, providers: [fake], asked: new Set() })).toBe(20);
    expect([...new Set(fake.requests.map((r) => r.asset))]).toEqual([ETH, EUR_REFERENCE]);
  });

  it('does not ask again in the same process for days the provider does not know', async () => {
    const store = new MemoryStore(new Map([[BNB, day('2026-01-01')]]), day('2026-01-21'));
    const fake = provider(day('2026-01-11'), 500);
    const asked = new Set<string>();
    expect(await backfillPrices({ store, providers: [fake], asked })).toBe(10);
    expect(await backfillPrices({ store, providers: [fake], asked })).toBe(0);
    expect(fake.requests).toHaveLength(2);
    expect(await backfillPrices({ store, providers: [fake], asked })).toBe(0);
    expect(fake.requests).toHaveLength(2);
  });
});
