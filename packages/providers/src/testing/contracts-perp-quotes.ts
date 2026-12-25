import type { PerpBookLevel, PerpQuoteProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Capability contract suite of the public prices of a perp venue (ADR 0045). */

/** Minutes of trades in the fixtures. */
const TAPE_MINUTES = 60;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

export interface PerpQuoteContract {
  readonly create: AdapterFactory<PerpQuoteProvider>;
  /** The quotes, then the book and an hour of trades of `coin`. */
  readonly fixtures: readonly RecordedExchange[];
  readonly coin: string;
  /** The first of the 60 minutes recorded of its trades. */
  readonly tapeFrom: number;
  /** The venue publishes no trades: its tape says that none is known. */
  readonly withoutTape?: true;
}

/** Each side from its best price outwards, with something offered at every price. */
function expectSide(levels: readonly PerpBookLevel[], direction: 1 | -1): void {
  expect(levels.length).toBeGreaterThan(0);
  for (const [i, level] of levels.entries()) {
    expect(Number(level.size)).toBeGreaterThan(0);
    const before = levels[i - 1];
    if (before !== undefined)
      expect((Number(level.price) - Number(before.price)) * direction).toBeGreaterThanOrEqual(0);
  }
}

export function describePerpQuoteContract(name: string, contract: PerpQuoteContract): void {
  const provider = (): PerpQuoteProvider => contract.create(replayFetch(contract.fixtures), new ManualClock());
  describe(`PerpQuoteProvider contract: ${name}`, () => {
    it('quotes its open markets once each, as exact decimals', async () => {
      const source = provider();
      const quotes = await source.quotes();
      expect(new Set(quotes.map((q) => q.coin)).size).toBe(quotes.length);
      for (const quote of quotes) {
        expect(quote.venue).toBe(source.venue);
        for (const value of [quote.mark, quote.funding, quote.volume24h]) expect(value).toMatch(DECIMAL);
        expect(Number(quote.mark)).toBeGreaterThan(0);
        // Per hour: even a market in trouble pays a few percent at most.
        expect(Math.abs(Number(quote.funding))).toBeLessThan(0.05);
      }
    });

    it('keeps to the coins asked for', async () => {
      const quotes = await provider().quotes({ coins: [contract.coin, 'NOSUCHCOIN'] });
      expect(quotes.map((q) => q.coin)).toEqual([contract.coin]);
    });

    it('gives a book around the price it quotes, the best prices first', async () => {
      const source = provider();
      const [quote] = await source.quotes({ coins: [contract.coin] });
      const { bids, asks } = await source.book(contract.coin);
      expectSide(bids, -1);
      expectSide(asks, 1);
      const [bid, ask, mark] = [bids[0]?.price, asks[0]?.price, quote?.mark].map(Number) as [number, number, number];
      expect(ask).toBeGreaterThan(bid);
      expect(Math.abs((bid + ask) / 2 / mark - 1)).toBeLessThan(0.02);
    });

    it('gives the minutes it traded in, in order, and since when they are all there', async () => {
      const source = provider();
      const { from, minutes } = await source.tape(contract.coin, contract.tapeFrom, TAPE_MINUTES);
      if (contract.withoutTape === true) {
        expect({ from, minutes }).toEqual({ from: contract.tapeFrom + TAPE_MINUTES * 60_000, minutes: [] });
        return;
      }
      expect(from).toBeGreaterThanOrEqual(contract.tapeFrom);
      expect(minutes.length).toBeGreaterThan(0);
      const starts = minutes.map((m) => m.start);
      expect(starts).toEqual([...new Set(starts)].sort((a, b) => a - b));
      for (const { start, low, high, close } of minutes) {
        expect(start % 60_000).toBe(0);
        expect(start).toBeGreaterThanOrEqual(from);
        expect(start).toBeLessThan(contract.tapeFrom + TAPE_MINUTES * 60_000);
        expect(Number(low)).toBeLessThanOrEqual(Number(close));
        expect(Number(high)).toBeGreaterThanOrEqual(Number(close));
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))('fails cleanly on %s', async (_label, s) => {
      const failing = contract.create(s.fetch, new ManualClock());
      await expectCleanFailure(async () => {
        const quotes = await failing.quotes();
        return { failedCount: quotes.length === 0 ? 1 : 0, requested: 1 };
      }, s.kinds);
    });
  });
}
