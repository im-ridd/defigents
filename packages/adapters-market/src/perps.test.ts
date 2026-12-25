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
import {
  ArchPerps,
  AsterPerps,
  ExtendedPerps,
  ImperialPerps,
  LighterPerps,
  PacificaPerps,
  PerpFunding,
} from './index.ts';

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
const ARCH_TAPE_FROM = 1_798_107_120_000;

for (const [file, create] of Object.entries(VENUES)) {
  describePerpQuoteContract(file, {
    create: (fetch, clock) => create(http(fetch, clock)),
    fixtures: fixture(file),
    coin: 'SOL',
    tapeFrom: TAPE_FROM,
  });
}

describePerpQuoteContract('arch-perps', {
  create: (fetch, clock) => new ArchPerps({ http: http(fetch, clock) }),
  fixtures: fixture('arch-perps'),
  coin: 'SOL',
  tapeFrom: ARCH_TAPE_FROM,
});

describePerpQuoteContract('imperial-perps', {
  create: (fetch, clock) => new ImperialPerps({ http: http(fetch, clock) }),
  fixtures: fixture('imperial-perps'),
  coin: 'SOL',
  tapeFrom: ARCH_TAPE_FROM,
  withoutTape: true,
});

describe("Imperial, which fills at others' prices", () => {
  const clock = new ManualClock();
  const answering = (body: unknown): ImperialPerps =>
    new ImperialPerps({ http: http(() => Promise.resolve(jsonResponse(200, body)), clock) });
  const market = {
    symbol: 'SOL',
    markPrice: 61.391,
    imperialFundingRate1hPct: 0.00125,
    fundingRate1hPct: 0.0012,
    dailyQuoteTokenVolume: 34_404_641.5,
    volume24hUsd: 1000,
    reduceOnly: false,
  };
  const book = { bids: [{ price: 61.3, size: 2 }], asks: [{ price: 61.4, size: 3 }], venueReachable: true };

  it('turns percents into rates, and quotes the volume of the market behind it', async () => {
    expect(await answering([market]).quotes()).toEqual([
      { venue: 'imperial', coin: 'SOL', mark: '61.391', funding: '0.0000125', volume24h: '34404641.5' },
    ]);
  });

  it('goes on with the rate it follows while nobody holds a position there', async () => {
    const [quote] = await answering([{ ...market, imperialFundingRate1hPct: null }]).quotes();
    expect(quote?.funding).toBe('0.000012');
  });

  it('counts no volume where it does not know it', async () => {
    const [quote] = await answering([{ ...market, dailyQuoteTokenVolume: null }]).quotes();
    expect(quote?.volume24h).toBe('0');
  });

  it.each([
    ['only open to close positions', { reduceOnly: true }],
    ['without a price', { markPrice: null }],
    ['without any funding rate', { imperialFundingRate1hPct: null, fundingRate1hPct: null }],
  ])('leaves out a market %s', async (_name, change) => {
    const quotes = await answering([
      { ...market, symbol: 'ETH' },
      { ...market, ...change },
    ]).quotes();
    expect(quotes.map((q) => q.coin)).toEqual(['ETH']);
  });

  it('does not answer with an empty list, as right after it restarts', async () => {
    await expect(answering([]).quotes()).rejects.toMatchObject({ kind: 'invalid-response' });
  });

  it.each([
    ['is halted', { halt: { halted: true } }],
    ['has no live prices', { venueReachable: false }],
  ])('has no book for a market that %s', async (_name, change) => {
    const open = { ...book, halt: { halted: false } };
    expect((await answering(open).book('SOL')).asks).toEqual([{ price: '61.4', size: '3' }]);
    await expect(answering({ ...open, ...change }).book('SOL')).rejects.toMatchObject({ kind: 'rejected' });
  });
});

describe('Arch, where one maker stands behind every price', () => {
  const clock = new ManualClock();
  const recorded = (): ArchPerps => new ArchPerps({ http: http(replayFetch(fixture('arch-perps')), clock) });
  const answering = (body: unknown): ArchPerps =>
    new ArchPerps({ http: http(() => Promise.resolve(jsonResponse(200, body)), clock) });
  const market = {
    market: 7,
    symbol: 'SOL-PERP',
    lots_per_unit: 1000,
    marked: true,
    mark_price: 60_000,
    bid: 59_970,
    ask: 60_030,
    funding_rate_ppm_per_hour: -13,
    volume_24h: 1_500_000,
  };
  const model = { mid: 60, buy_bps: 2, sell_bps: 1, bps_per_100k: 0, impact_k: 0.01 };
  const curve = { lots_per_unit: 1000, max_lots: 100_000, age_ms: 10, valid_for_ms: 500, model };
  /** The quotes first, so that the coin has its number; then `body` for whatever is asked. */
  const thenAnswering = async (body: unknown): Promise<ArchPerps> => {
    const answers: unknown[] = [[market], body];
    const arch = new ArchPerps({
      http: http(() => Promise.resolve(jsonResponse(200, answers.shift())), clock),
    });
    await arch.quotes();
    return arch;
  };

  it('turns prices by the lot into USD per coin, and parts per million into rates', async () => {
    expect(await answering([market]).quotes()).toEqual([
      {
        venue: 'arch',
        coin: 'SOL',
        mark: '60',
        funding: '-0.000013',
        volume24h: '1.5',
        spread: '0.001',
      },
    ]);
  });

  it.each([
    ['not priced since the venue started', { marked: false }],
    ['closed around a share split', { split: { closed: true, close_at_ms: 1, reopen_at_ms: 2 } }],
  ])('leaves out a market %s', async (_name, change) => {
    const quotes = await answering([
      { ...market, symbol: 'ETH-PERP' },
      { ...market, ...change },
    ]).quotes();
    expect(quotes.map((q) => q.coin)).toEqual(['ETH']);
  });

  it('keeps a market its maker does not quote now, without a spread', async () => {
    const [quote] = await answering([{ ...market, bid: null, ask: null, volume_24h: null }]).quotes();
    expect(quote).toMatchObject({ coin: 'SOL', volume24h: '0' });
    expect(quote).not.toHaveProperty('spread');
  });

  it("makes a book of the maker's curve: a thousand dollars cost what the venue says they do", async () => {
    const arch = recorded();
    const [quote] = await arch.quotes({ coins: ['SOL'] });
    const { bids, asks } = await arch.book('SOL');
    const mark = Number(quote?.mark);
    const average = (levels: typeof asks): number => {
      let [left, paid] = [1000 / mark, 0];
      for (const { price, size } of levels) {
        const taken = Math.min(left, Number(size));
        paid += taken * Number(price);
        left -= taken;
      }
      return paid / (1000 / mark);
    };
    // Read a moment apart, and rounded against the order at every step.
    const crossing = (average(asks) - average(bids)) / mark;
    expect(crossing).toBeGreaterThan(Number(quote?.spread) - 0.00002);
    expect(crossing).toBeLessThan(Number(quote?.spread) + 0.0001);
  });

  it('asks more for a larger order, up to the largest the maker takes', async () => {
    const { bids, asks } = await (await thenAnswering({ ...curve, max_lots: 20_000 })).book('SOL');
    // 100 USD at 60: 1.666 coins, 2.1 basis points above the middle and 1.1 below, rounded against the order.
    expect(asks[0]).toEqual({ price: '60.013', size: '1.666' });
    expect(bids[0]).toEqual({ price: '59.993', size: '1.666' });
    const prices = asks.map((l) => Number(l.price));
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(prices.at(-1)).toBeGreaterThan(60.013);
    expect(asks.reduce((sum, l) => sum + Number(l.size), 0)).toBeCloseTo(20);
  });

  it.each([
    ['gives no price', { model: null }],
    ['stopped refreshing its price', { age_ms: 900 }],
  ])('has no book while its maker %s', async (_name, change) => {
    const arch = await thenAnswering({ ...curve, ...change });
    await expect(arch.book('SOL')).rejects.toMatchObject({ kind: 'rejected' });
  });

  it("finds a market's number by itself, and has no book for one that does not exist", async () => {
    expect((await recorded().book('SOL')).asks.length).toBeGreaterThan(0);
    await expect(recorded().book('NOSUCHCOIN')).rejects.toMatchObject({ kind: 'rejected' });
  });
});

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
