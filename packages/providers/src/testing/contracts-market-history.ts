import {
  MARKET_CANDLE_MS,
  type FundingHistoryProvider,
  type FundingHistoryRequest,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Capability contract suites of a market's history (Agents 4-4): candles with volume, past funding. */

const POSITIVE = /^\d+(?:\.\d+)?$/;
const NONZERO = /[1-9]/;
const SIGNED = /^-?\d+(?:\.\d+)?$/;
const HOUR_MS = 3_600_000;

const silentFetch: FetchFn = () => Promise.reject(new Error('no call expected'));

export interface MarketCandlesContract {
  readonly create: AdapterFactory<MarketCandleProvider>;
  readonly fixtures: readonly RecordedExchange[];
  readonly recordedAt: Date;
  /** A market the source has, as recorded. */
  readonly request: MarketCandleRequest;
  /** A market the source does not have: none, without asking. */
  readonly foreign: MarketCandleRequest;
  readonly rateLimitBody?: unknown;
}

/**
 * Candles oldest first, each starting on its interval inside the window asked, with exact positive
 * prices (low and high around open and close) and a volume; nothing for a market not served.
 */
export function describeMarketCandlesContract(name: string, contract: MarketCandlesContract): void {
  describe(`MarketCandleProvider contract: ${name}`, () => {
    const clock = (): ManualClock => new ManualClock(contract.recordedAt.getTime());

    it('reads the candles of a market it has, oldest first, within the window, with the volume', async () => {
      const { request } = contract;
      const provider = contract.create(replayFetch(contract.fixtures), clock());
      expect(provider.supports(request.market)).toBe(true);
      const candles = await provider.marketCandles(request);
      expect(candles.length).toBeGreaterThan(1);
      expect(candles.length).toBeLessThanOrEqual(provider.maxCandles);
      const step = MARKET_CANDLE_MS[request.interval];
      candles.forEach((candle, index) => {
        for (const price of [candle.open, candle.high, candle.low, candle.close]) {
          expect(price).toMatch(POSITIVE);
          expect(price).toMatch(NONZERO);
        }
        expect(candle.volume).toMatch(POSITIVE);
        const [open, high, low, close] = [candle.open, candle.high, candle.low, candle.close].map(Number);
        expect(low).toBeLessThanOrEqual(Math.min(open ?? 0, close ?? 0));
        expect(high).toBeGreaterThanOrEqual(Math.max(open ?? 0, close ?? 0));
        expect(candle.start.getTime() % step, 'candles start on their interval').toBe(0);
        expect(candle.start.getTime()).toBeGreaterThanOrEqual(request.from.getTime());
        expect(candle.start.getTime()).toBeLessThanOrEqual(request.to.getTime());
        const previous = candles[index - 1];
        if (previous) expect(candle.start.getTime()).toBeGreaterThan(previous.start.getTime());
      });
    });

    it('has nothing for a market it does not serve, without asking', async () => {
      const provider = contract.create(silentFetch, clock());
      expect(provider.supports(contract.foreign.market)).toBe(false);
      expect(await provider.marketCandles(contract.foreign)).toEqual([]);
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, clock());
        await expectCleanFailure(async () => {
          const candles = await provider.marketCandles(contract.request);
          return { failedCount: candles.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface FundingHistoryContract {
  readonly create: AdapterFactory<FundingHistoryProvider>;
  readonly fixtures: readonly RecordedExchange[];
  readonly recordedAt: Date;
  /** A market the venue has, as recorded. */
  readonly request: FundingHistoryRequest;
  /** A market the venue does not have: none, without asking. */
  readonly foreign: FundingHistoryRequest;
  readonly rateLimitBody?: unknown;
}

/** Hourly rates oldest first, one per hour at most, on the hour, inside the window asked. */
export function describeFundingHistoryContract(name: string, contract: FundingHistoryContract): void {
  describe(`FundingHistoryProvider contract: ${name}`, () => {
    const clock = (): ManualClock => new ManualClock(contract.recordedAt.getTime());

    it('reads hourly rates of a market it has, oldest first, within the window', async () => {
      const { request } = contract;
      const provider = contract.create(replayFetch(contract.fixtures), clock());
      expect(provider.supports(request.market)).toBe(true);
      const rates = await provider.fundingHistory(request);
      expect(rates.length).toBeGreaterThan(1);
      rates.forEach((rate, index) => {
        expect(rate.rate).toMatch(SIGNED);
        expect(rate.at.getTime() % HOUR_MS, 'rates sit on the hour').toBe(0);
        expect(rate.at.getTime()).toBeGreaterThanOrEqual(request.from.getTime());
        expect(rate.at.getTime()).toBeLessThanOrEqual(request.to.getTime());
        const previous = rates[index - 1];
        if (previous) expect(rate.at.getTime()).toBeGreaterThan(previous.at.getTime());
      });
    });

    it('has nothing for a market it does not serve, without asking', async () => {
      const provider = contract.create(silentFetch, clock());
      expect(provider.supports(contract.foreign.market)).toBe(false);
      expect(await provider.fundingHistory(contract.foreign)).toEqual([]);
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, clock());
        await expectCleanFailure(async () => {
          const rates = await provider.fundingHistory(contract.request);
          return { failedCount: rates.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
