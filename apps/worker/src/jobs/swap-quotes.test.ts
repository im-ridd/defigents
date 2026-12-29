import {
  decimal,
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
  type PriceProvider,
} from '@defigents/core';
import type { SwapQuoteRounds, SwapQuoteSample } from '@defigents/db';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { COMPARED_SWAPS, recordSwapQuoteRound, type SwapQuoteDependencies } from './swap-quotes.ts';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 26, 18, 20, 5);
const ROUND = Date.UTC(2026, 11, 26, 18);
const { btc, eth, usdtTron } = DEPOSIT_SWAP_COINS;

/** Every coin at 50 dollars, BTC at 50,000; a coin can have no price. */
function pricesWithout(missing?: AssetId): Pick<PriceProvider, 'getPrices'> {
  return {
    getPrices: ({ assets }) => {
      const provenance = { source: 'test', fetchedAt: new Date(START) };
      const prices = assets
        .filter((asset) => asset !== missing)
        .map((assetId) => ({ assetId, usd: decimal(assetId === btc.asset ? '50000' : '50'), provenance }));
      return Promise.resolve({ prices, assets: [] });
    },
  };
}

class Service implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly asked: DepositSwapRequest[] = [];
  failure: Error | undefined;

  constructor(id: string, takesAppFee: boolean) {
    this.id = id;
    this.takesAppFee = takesAppFee;
  }

  /** It has no Tether. */
  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== usdtTron.asset && buy !== usdtTron.asset;
  }

  quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    this.asked.push(request);
    if (this.failure) return Promise.reject(this.failure);
    const { sell, buy, amount, appFeeBps } = request;
    return Promise.resolve({
      provider: this.id,
      sell,
      buy,
      sellAmount: amount,
      expectedBuy: 1000n,
      minBuy: this.takesAppFee ? 990n : null,
      appFeeBps,
      seconds: null,
      expiresAt: new Date(START + 60_000),
    });
  }
}

function setup(rounds?: SwapQuoteRounds) {
  const services = [new Service('ours', true), new Service('public', false)] as const;
  const saved: { round: Date; samples: readonly SwapQuoteSample[] }[] = [];
  const clock = new ManualClock(START);
  const deps: SwapQuoteDependencies = {
    quoters: services,
    prices: pricesWithout(),
    addresses: new Map([
      [btc.asset, 'a bitcoin address'],
      [eth.asset, 'an ethereum address'],
    ]),
    clock,
    store: {
      rounds: () => Promise.resolve(rounds),
      save: (round, samples) => {
        saved.push({ round, samples });
        return Promise.resolve(samples.length);
      },
    },
  };
  return { deps, services, saved, clock };
}

const sampleOf = (samples: readonly SwapQuoteSample[], provider: string, buy: AssetId, usd: number) =>
  samples.find((s) => s.provider === provider && s.sell === btc.asset && s.buy === buy && s.usd === usd);

describe('the comparison of the swap services', () => {
  it('compares eleven swaps in three sizes', () => {
    expect(COMPARED_SWAPS).toHaveLength(33);
  });

  it('saves a row for every service and swap, with our fee where it can be taken', async () => {
    const { deps, services, saved } = setup();
    expect(await recordSwapQuoteRound(deps)).toBe(66);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.round).toEqual(new Date(ROUND));
    const samples = saved[0]?.samples ?? [];
    // 1,000 dollars of BTC at 50,000.
    expect(services[0].asked[1]).toEqual({
      sell: btc.asset,
      buy: eth.asset,
      amount: 2_000_000n,
      recipient: 'an ethereum address',
      refundTo: 'a bitcoin address',
      appFeeBps: 40,
    });
    expect(sampleOf(samples, 'ours', eth.asset, 1000)).toEqual({
      provider: 'ours',
      sell: btc.asset,
      buy: eth.asset,
      usd: 1000,
      askedAt: new Date(START),
      sellAmount: 2_000_000n,
      sellPrice: '50000',
      buyPrice: '50',
      appFeeBps: 40,
      expectedBuy: 1000n,
      minBuy: 990n,
      seconds: null,
      missing: null,
      detail: null,
    });
    expect(sampleOf(samples, 'public', eth.asset, 1000)).toMatchObject({ appFeeBps: 0, minBuy: null, missing: null });
    expect(sampleOf(samples, 'ours', usdtTron.asset, 120)).toMatchObject({ expectedBuy: null, missing: 'unsupported' });
  });

  it('keeps the reason of a missing quote without stopping the other services', async () => {
    const { deps, services, saved } = setup();
    services[0].failure = new Error('connection reset');
    services[1].failure = new DepositSwapRefusedError('too-small', 'below its minimum');
    await recordSwapQuoteRound(deps);
    const samples = saved[0]?.samples ?? [];
    const outage = sampleOf(samples, 'ours', eth.asset, 120);
    expect(outage).toMatchObject({ expectedBuy: null, missing: 'unavailable' });
    expect(outage?.detail).toContain('connection reset');
    expect(sampleOf(samples, 'public', eth.asset, 120)).toMatchObject({ missing: 'too-small' });
  });

  it('leaves out a swap without market prices, and fails when no swap has them', async () => {
    const { deps, saved } = setup();
    // Two services, three pairs with Tether, three sizes less than all the 66 rows.
    expect(await recordSwapQuoteRound({ ...deps, prices: pricesWithout(usdtTron.asset) })).toBe(66 - 18);
    const noPrices = { getPrices: () => Promise.reject(new Error('prices are down')) };
    await expect(recordSwapQuoteRound({ ...deps, prices: noPrices })).rejects.toThrow('prices are down');
    expect(saved).toHaveLength(1);
  });

  it('asks once an hour for seven days, then once in six hours without an end', async () => {
    const round = (at: number) => new Date(at);
    const again = setup({ first: round(ROUND), last: round(ROUND) });
    expect(await recordSwapQuoteRound(again.deps)).toBe(0);
    const week = 7 * 24 * HOUR;
    const lastHour = setup({ first: round(ROUND + HOUR - week), last: round(ROUND - HOUR) });
    expect(await recordSwapQuoteRound(lastHour.deps)).toBe(66);
    const over = (hours: number) => setup({ first: round(ROUND - week), last: round(ROUND - hours * HOUR) });
    const early = over(5);
    expect(await recordSwapQuoteRound(early.deps)).toBe(0);
    expect(early.services[0].asked).toEqual([]);
    expect(await recordSwapQuoteRound(over(6).deps)).toBe(66);
    const later = setup({ first: round(ROUND - 50 * week), last: round(ROUND - 9 * HOUR) });
    expect(await recordSwapQuoteRound(later.deps)).toBe(66);
  });
});
