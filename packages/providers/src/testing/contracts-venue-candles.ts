import type { VenueCandleInterval, VenueCandleRequest, VenueCandles } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Capability contract suite of a venue's price candles (Agents 3-10c). */

const POSITIVE = /^\d+(?:\.\d+)?$/;
const NONZERO = /[1-9]/;

const INTERVAL_MS: Readonly<Record<VenueCandleInterval, number>> = {
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

const silentFetch: FetchFn = () => Promise.reject(new Error('no call expected'));

export interface VenueCandlesContract {
  readonly create: AdapterFactory<VenueCandles>;
  readonly fixtures: readonly RecordedExchange[];
  readonly recordedAt: Date;
  /** A listed market, as recorded. */
  readonly request: VenueCandleRequest;
  /** A market of another venue: none, without asking. */
  readonly foreign: VenueCandleRequest;
  /** The venue's "rate limited" answer delivered with HTTP 200, when it has one. */
  readonly rateLimitBody?: unknown;
}

/**
 * Candles oldest first, one per interval inside the window asked, each an exact positive decimal
 * with the low and the high around the open and the close; nothing for another venue's market.
 */
export function describeVenueCandlesContract(name: string, contract: VenueCandlesContract): void {
  describe(`VenueCandles contract: ${name}`, () => {
    const clock = (): ManualClock => new ManualClock(contract.recordedAt.getTime());

    it('reads the candles of a listed market, oldest first, within the window', async () => {
      const { request } = contract;
      const candles = await contract.create(replayFetch(contract.fixtures), clock()).candles(request);
      expect(candles.length).toBeGreaterThan(1);
      const step = INTERVAL_MS[request.interval];
      expect(candles.length).toBeLessThanOrEqual(Math.ceil((request.to.getTime() - request.from.getTime()) / step) + 1);
      candles.forEach((candle, index) => {
        for (const price of [candle.open, candle.high, candle.low, candle.close]) {
          expect(price).toMatch(POSITIVE);
          expect(price).toMatch(NONZERO);
        }
        const [open, high, low, close] = [candle.open, candle.high, candle.low, candle.close].map(Number);
        expect(low).toBeLessThanOrEqual(Math.min(open ?? 0, close ?? 0));
        expect(high).toBeGreaterThanOrEqual(Math.max(open ?? 0, close ?? 0));
        expect(candle.start.getTime() % step, 'candles start on their interval').toBe(0);
        expect(candle.start.getTime()).toBeGreaterThanOrEqual(request.from.getTime() - step);
        expect(candle.start.getTime()).toBeLessThanOrEqual(request.to.getTime());
        const previous = candles[index - 1];
        if (previous) expect(candle.start.getTime()).toBeGreaterThan(previous.start.getTime());
      });
    });

    it('gives nothing for a market of another venue, without asking', async () => {
      expect(await contract.create(silentFetch, clock()).candles(contract.foreign)).toEqual([]);
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, clock());
        await expectCleanFailure(async () => {
          const candles = await provider.candles(contract.request);
          return { failedCount: candles.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
