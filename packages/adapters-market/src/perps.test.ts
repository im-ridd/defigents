import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PerpQuoteProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describePerpQuoteContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  preciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { AsterPerps, ExtendedPerps, LighterPerps, PacificaPerps, PerpFunding } from './index.ts';

const fixture = (file: string): readonly RecordedExchange[] =>
  (
    parsePreciseJson(readFileSync(resolve(import.meta.dirname, `../fixtures/${file}.json`), 'utf8')) as {
      exchanges: RecordedExchange[];
    }
  ).exchanges;

const http = (fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate('perps', DEFAULT_GATE_POLICY, { clock }), { fetch });

const VENUES: Record<string, (http: HttpClient) => PerpQuoteProvider> = {
  'pacifica-perps': (client) => new PacificaPerps({ http: client }),
  'extended-perps': (client) => new ExtendedPerps({ http: client }),
  'lighter-perps': (client) => new LighterPerps({ http: client }),
  'aster-perps': (client) => new AsterPerps({ http: client }),
};

/** When the recorded hour of trades starts. */
const TAPE_FROM = 1_798_042_500_000;

for (const [file, create] of Object.entries(VENUES)) {
  describePerpQuoteContract(file, {
    create: (fetch, clock) => create(http(fetch, clock)),
    fixtures: fixture(file),
    coin: 'SOL',
    tapeFrom: TAPE_FROM,
  });
}

describe('perp venues', () => {
  const clock = new ManualClock();

  it('leaves out a delisted market that still shows a price and a funding rate', async () => {
    const recorded = preciseJson(fixture('extended-perps'));
    expect(recorded).toContain('INIT-USD');
    const extended = new ExtendedPerps({ http: http(replayFetch(fixture('extended-perps')), clock) });
    expect((await extended.quotes()).map((q) => q.coin)).not.toContain('INIT');
  });

  it("states Lighter's eight-hour rate per hour", async () => {
    const exchanges = fixture('lighter-perps');
    const lighter = new LighterPerps({ http: http(replayFetch(exchanges), clock) });
    const [sol] = await lighter.quotes({ coins: ['SOL'] });
    const rates = exchanges
      .map((e) => e.response.body as { funding_rates?: { exchange: string; symbol: string; rate: unknown }[] })
      .flatMap((b) => b.funding_rates ?? []);
    const eightHours = Number(rates.find((r) => r.exchange === 'lighter' && r.symbol === 'SOL')?.rate);
    expect(Number(sol?.funding)).toBeCloseTo(eightHours / 8, 10);
  });

  it("finds a market's number by itself, and has no book for one that does not exist", async () => {
    const lighter = new LighterPerps({ http: http(replayFetch(fixture('lighter-perps')), clock) });
    expect((await lighter.book('SOL')).bids.length).toBeGreaterThan(0);
    await expect(lighter.book('NOSUCHCOIN')).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('leaves out the markets Extended only quotes on request', async () => {
    expect(preciseJson(fixture('extended-perps'))).toContain('WLFI-USD');
    const extended = new ExtendedPerps({ http: http(replayFetch(fixture('extended-perps')), clock) });
    expect((await extended.quotes()).map((q) => q.coin)).not.toContain('WLFI');
  });

  describe('the minutes with trades', () => {
    const extendedWith = (data: unknown[]): ExtendedPerps =>
      new ExtendedPerps({
        http: http(() => Promise.resolve(jsonResponse(200, { status: 'OK', data })), clock),
      });
    const trade = (minute: number, p: string) => ({ T: TAPE_FROM + minute * 60_000 + 500, p });

    it("are made of Extended's own trades", async () => {
      const tape = await extendedWith([trade(3, '101'), trade(0, '99'), trade(0, '100.5')]).tape('SOL', TAPE_FROM, 60);
      expect(tape).toEqual({
        from: TAPE_FROM,
        minutes: [
          { start: TAPE_FROM, low: '99', high: '100.5', close: '100.5' },
          { start: TAPE_FROM + 180_000, low: '101', high: '101', close: '101' },
        ],
      });
    });

    it('say since when they are known if Extended had more trades than it gives', async () => {
      const last50 = Array.from({ length: 50 }, (_, i) => trade(10 + Math.floor(i / 5), '100'));
      const tape = await extendedWith(last50).tape('SOL', TAPE_FROM, 60);
      expect(tape.from).toBe(TAPE_FROM + 11 * 60_000);
      expect(tape.minutes[0]?.start).toBe(tape.from);
    });

    it('leave out a candle without volume, whose price is an old one', async () => {
      const candle = (minute: number, price: string, volume: string) => [
        TAPE_FROM + minute * 60_000,
        price,
        price,
        price,
        price,
        volume,
        'unread',
      ];
      const body = [candle(0, '100', '3'), candle(1, '100', '0'), candle(2, '101', '1')];
      const aster = new AsterPerps({ http: http(() => Promise.resolve(jsonResponse(200, body)), clock) });
      const { minutes } = await aster.tape('SOL', TAPE_FROM, 60);
      expect(minutes.map((m) => m.close)).toEqual(['100', '101']);
    });
  });

  it('gives the hourly funding series of a venue', async () => {
    const pacifica = new PacificaPerps({ http: http(replayFetch(fixture('pacifica-perps')), clock) });
    const figures = await new PerpFunding(pacifica, clock).metrics({ coins: ['SOL'] });
    expect(figures).toEqual([expect.objectContaining({ venue: 'pacifica', metric: 'funding', subject: 'SOL' })]);
  });
});
