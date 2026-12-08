import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WHOLE_MARKET, type MarketMetric, type MarketScope } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeMarketMetricsContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import {
  AsterFunding,
  BinanceFutures,
  BinanceOpenInterest,
  BitgetMarket,
  BybitAccountRatio,
  BybitOpenInterest,
  CoinbasePremium,
  CoinGeckoDominance,
  DefiLlamaStablecoinChains,
  DefiLlamaStablecoins,
  DeribitOptionsBook,
  DeribitVolatility,
  DydxMarket,
  FearGreedIndex,
  GateMarket,
  LighterFunding,
  MARKET_MAJORS,
  OkxMarket,
  PolymarketFed,
} from './index.ts';

interface Fixture {
  readonly recordedAt: Date;
  readonly exchanges: readonly RecordedExchange[];
}

function fixture(file: string): Fixture {
  const raw = parsePreciseJson(readFileSync(resolve(import.meta.dirname, `../fixtures/${file}.json`), 'utf8')) as {
    recordedAt: string;
    exchanges: RecordedExchange[];
  };
  return { recordedAt: new Date(raw.recordedAt), exchanges: raw.exchanges };
}

const http = (fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate('market', DEFAULT_GATE_POLICY, { clock }), { fetch });

const SOURCES = {
  'binance-futures': {
    create: (fetch: FetchFn, clock: Clock) => new BinanceFutures({ http: http(fetch, clock) }),
    metrics: ['top-trader-long-share', 'account-long-share', 'taker-buy-sell-ratio'],
  },
  'bybit-account-ratio': {
    create: (fetch: FetchFn, clock: Clock) => new BybitAccountRatio({ http: http(fetch, clock) }),
    metrics: ['account-long-share'],
    rateLimitBody: { retCode: 10006, retMsg: 'Too many visits!', result: {} },
  },
  'fear-greed': {
    create: (fetch: FetchFn, clock: Clock) => new FearGreedIndex({ http: http(fetch, clock) }),
    metrics: ['fear-greed'],
  },
  'coingecko-dominance': {
    create: (fetch: FetchFn, clock: Clock) => new CoinGeckoDominance({ http: http(fetch, clock) }),
    metrics: ['dominance'],
  },
  'deribit-dvol': {
    create: (fetch: FetchFn, clock: Clock) => new DeribitVolatility({ http: http(fetch, clock), clock }),
    metrics: ['implied-volatility'],
  },
  'defillama-stablecoins': {
    create: (fetch: FetchFn, clock: Clock) => new DefiLlamaStablecoins({ http: http(fetch, clock) }),
    metrics: ['stablecoin-supply'],
  },
  'defillama-stablecoin-chains': {
    create: (fetch: FetchFn, clock: Clock) => new DefiLlamaStablecoinChains({ http: http(fetch, clock), clock }),
    metrics: ['stablecoin-supply'],
  },
  'polymarket-fed': {
    create: (fetch: FetchFn, clock: Clock) => new PolymarketFed({ http: http(fetch, clock), clock }),
    metrics: ['fed-decision'],
  },
  'okx-market': {
    create: (fetch: FetchFn, clock: Clock) => new OkxMarket({ http: http(fetch, clock) }),
    metrics: ['funding', 'open-interest', 'account-long-share', 'taker-buy-sell-ratio'],
    rateLimitBody: { code: '50011', msg: 'Too Many Requests', data: [] },
  },
  'bybit-open-interest': {
    create: (fetch: FetchFn, clock: Clock) => new BybitOpenInterest({ http: http(fetch, clock) }),
    metrics: ['open-interest'],
    rateLimitBody: { retCode: 10006, retMsg: 'Too many visits!', result: {} },
  },
  'binance-open-interest': {
    create: (fetch: FetchFn, clock: Clock) => new BinanceOpenInterest({ http: http(fetch, clock) }),
    metrics: ['open-interest'],
  },
  'bitget-market': {
    create: (fetch: FetchFn, clock: Clock) => new BitgetMarket({ http: http(fetch, clock) }),
    metrics: ['funding', 'open-interest'],
    rateLimitBody: { code: '429', msg: 'Too Many Requests', data: [] },
  },
  'gate-market': {
    create: (fetch: FetchFn, clock: Clock) => new GateMarket({ http: http(fetch, clock), clock }),
    metrics: ['funding', 'open-interest'],
  },
  'aster-funding': {
    create: (fetch: FetchFn, clock: Clock) => new AsterFunding({ http: http(fetch, clock) }),
    metrics: ['funding'],
  },
  'dydx-market': {
    create: (fetch: FetchFn, clock: Clock) => new DydxMarket({ http: http(fetch, clock), clock }),
    metrics: ['funding', 'open-interest'],
  },
  'lighter-funding': {
    create: (fetch: FetchFn, clock: Clock) => new LighterFunding({ http: http(fetch, clock), clock }),
    metrics: ['funding'],
  },
  'coinbase-premium': {
    create: (fetch: FetchFn, clock: Clock) => new CoinbasePremium({ http: http(fetch, clock) }),
    metrics: ['coinbase-premium'],
  },
  'deribit-options': {
    create: (fetch: FetchFn, clock: Clock) => new DeribitOptionsBook({ http: http(fetch, clock) }),
    metrics: ['put-call-ratio', 'skew-25d'],
  },
} as const;

for (const [file, source] of Object.entries(SOURCES)) {
  const { recordedAt, exchanges } = fixture(file);
  describeMarketMetricsContract(file, {
    create: source.create,
    fixtures: exchanges,
    recordedAt,
    metrics: source.metrics,
    ...('rateLimitBody' in source ? { rateLimitBody: source.rateLimitBody } : {}),
  });
}

async function read(file: keyof typeof SOURCES, scope?: MarketScope): Promise<readonly MarketMetric[]> {
  const { recordedAt, exchanges } = fixture(file);
  return SOURCES[file].create(replayFetch(exchanges), new ManualClock(recordedAt.getTime())).metrics(scope);
}

const valueOf = (figures: readonly MarketMetric[], metric: string, subject: string): string | undefined =>
  figures.find((f) => f.metric === metric && f.subject === subject)?.value;

const subjects = (figures: readonly MarketMetric[]): Set<string> => new Set(figures.map((f) => f.subject));

describe('market context sources', () => {
  it('reads the crowd of every major on Binance, a day of hours, shares between 0 and 1', async () => {
    const figures = await read('binance-futures');
    expect(subjects(figures)).toEqual(new Set(MARKET_MAJORS));
    const shares = figures.filter((f) => f.metric === 'top-trader-long-share').map((f) => Number(f.value));
    expect(Math.min(...shares)).toBeGreaterThan(0);
    expect(Math.max(...shares)).toBeLessThan(1);
    expect(figures.filter((f) => f.metric === 'account-long-share' && f.subject === 'BTC')).toHaveLength(25);
  });

  it('reads the share of long accounts on Bybit for every major', async () => {
    expect(subjects(await read('bybit-account-ratio'))).toEqual(new Set(MARKET_MAJORS));
  });

  it('reads a month of fear and greed and of stablecoin supply, about the whole market', async () => {
    const fear = await read('fear-greed');
    const stable = await read('defillama-stablecoins');
    expect(fear).toHaveLength(31);
    expect(stable).toHaveLength(31);
    expect(subjects([...fear, ...stable])).toEqual(new Set([WHOLE_MARKET]));
    // Hundreds of billions of dollars: every peg counted, not a fraction of them.
    expect(Number(stable.at(-1)?.value)).toBeGreaterThan(1e11);
  });

  it("reads Bitcoin's share of the market as a fraction, and refuses a share out of range", async () => {
    expect((await read('coingecko-dominance')).map((f) => [f.venue, f.subject, f.value])).toEqual([
      ['coingecko', 'BTC', '0.54265975'],
    ]);
    const clock = new ManualClock();
    const global = (btc: number) => ({ data: { market_cap_percentage: { btc }, updated_at: 1796740655 } });
    const dominance = (body: unknown): CoinGeckoDominance =>
      new CoinGeckoDominance({ http: http(() => Promise.resolve(jsonResponse(200, body)), clock) });
    await expect(dominance(global(140)).metrics()).rejects.toThrow(/invalid global market/);
  });

  it('reads the volatility index of BTC and ETH', async () => {
    expect(subjects(await read('deribit-dvol'))).toEqual(new Set(['BTC', 'ETH']));
  });

  it('reads the outcomes of the next Fed decision, whose probabilities add up to about one', async () => {
    const figures = await read('polymarket-fed');
    for (const f of figures) expect(f.subject).toMatch(/^\d{4}-\d{2}-\d{2}\|.+/);
    const total = figures.reduce((sum, f) => sum + Number(f.value), 0);
    expect(total).toBeGreaterThan(0.9);
    expect(total).toBeLessThan(1.1);
  });

  it('reads Polymarket lists sent as arrays, and nothing without a decision ahead', async () => {
    const market = { groupItemTitle: 'No change', endDate: '2027-01-27T00:00:00Z', closed: false };
    const events = [
      { title: 'How many dissent?', closed: false, markets: [] },
      {
        title: 'Fed Decision in January?',
        closed: false,
        markets: [
          { ...market, outcomes: ['Yes', 'No'], outcomePrices: ['0.8', '0.2'] },
          { ...market, groupItemTitle: '25 bps cut', closed: true, outcomes: ['Yes', 'No'], outcomePrices: ['0', '1'] },
        ],
      },
    ];
    const clock = new ManualClock();
    const fed = (body: unknown): PolymarketFed =>
      new PolymarketFed({ http: http(() => Promise.resolve(jsonResponse(200, body)), clock), clock });
    const figures = await fed(events).metrics();
    expect(figures.map((f) => [f.subject, f.value])).toEqual([['2027-01-27|No change', '0.8']]);
    expect(await fed(events.slice(0, 1)).metrics()).toEqual([]);
  });
});

describe('funding and open interest on every venue (SM-2h)', () => {
  const scope: MarketScope = { coins: ['BTC', 'kPEPE', 'HYPE'] };
  const VENUE_WIDE = [
    'okx-market',
    'bybit-open-interest',
    'bitget-market',
    'gate-market',
    'aster-funding',
    'dydx-market',
    'lighter-funding',
  ] as const;

  it.each(VENUE_WIDE)('%s keeps the coins of the scope, under their Hyperliquid name', async (file) => {
    const figures = await read(file, scope);
    expect(figures.length).toBeGreaterThan(0);
    for (const f of figures) expect(scope.coins).toContain(f.subject);
    // Funding per hour: a fraction of a percent, never a rate of 8 hours read as one of an hour.
    for (const f of figures.filter((x) => x.metric === 'funding'))
      expect(Math.abs(Number(f.value))).toBeLessThan(0.003);
    // The small coins counted by the thousand elsewhere (1000PEPE) are Hyperliquid's kPEPE.
    if (file !== 'lighter-funding' && file !== 'aster-funding') expect(subjects(figures)).toContain('kPEPE');
  });

  it('turns each rate into a rate per hour, from the interval the venue states', async () => {
    // OKX: 8 hours between the last funding and the next.
    expect(valueOf(await read('okx-market', scope), 'funding', 'BTC')).toBe('0.000003338832');
    // Gate: 28800 seconds.
    expect(valueOf(await read('gate-market', scope), 'funding', 'BTC')).toBe('0.000005625');
    // Lighter states its hourly rate for 8 hours (as a JSON number); the other venues it lists are left out.
    const lighter = await read('lighter-funding', scope);
    expect(lighter.every((f) => f.venue === 'lighter')).toBe(true);
    expect(valueOf(lighter, 'funding', 'BTC')).toBe('0.000011999999');
  });

  it('values open interest in dollars', async () => {
    // Gate: contracts held, times the coins in one, times the mark price.
    expect(valueOf(await read('gate-market', scope), 'open-interest', 'BTC')).toBe('1421929665.97752');
    const binance = await read('binance-open-interest');
    expect(subjects(binance)).toEqual(new Set(MARKET_MAJORS));
    expect(Number(valueOf(binance, 'open-interest', 'BTC'))).toBeGreaterThan(1e9);
    // OKX: the swaps paid in USDT only, as on the other venues (not those paid in BTC or in USDC).
    expect(valueOf(await read('okx-market', scope), 'open-interest', 'BTC')).toBe('1402996894.22655345736395');
  });

  it('reads the OKX crowd of the majors as a share of accounts long', async () => {
    const shares = (await read('okx-market')).filter((f) => f.metric === 'account-long-share');
    expect(subjects(shares)).toEqual(new Set(MARKET_MAJORS));
    for (const s of shares) expect(Number(s.value)).toBeGreaterThan(0.3);
    for (const s of shares) expect(Number(s.value)).toBeLessThan(0.95);
  });
});

describe('US demand and the options (SM-2h)', () => {
  it('reads the Coinbase premium of BTC and ETH, with USDT valued in dollars', async () => {
    const figures = await read('coinbase-premium');
    expect(figures.map((f) => [f.subject, f.value])).toEqual([
      // 46270.35 / (46332.03 × 0.99907) - 1
      ['BTC', '-0.000402'],
      ['ETH', '0.000088'],
    ]);
    expect(figures[0]?.at.toISOString()).toBe('2026-12-06T23:17:58.297Z');
  });

  it('reads the put/call ratio and the month skew of BTC and ETH options', async () => {
    const figures = await read('deribit-options');
    // BTC: the 40000 put (delta -0.23) at 104.81 against the 54000 call (0.25) at 89.09, on 25 December.
    expect(figures.map((f) => [f.metric, f.subject, f.value])).toEqual([
      ['put-call-ratio', 'BTC', '1.4371'],
      ['skew-25d', 'BTC', '15.72'],
      ['put-call-ratio', 'ETH', '1.3501'],
      ['skew-25d', 'ETH', '17.11'],
    ]);
  });
});

describe('stablecoins per network (SM-2h)', () => {
  it('reads a month of the eight networks holding the most, at most twice a day', async () => {
    const { recordedAt, exchanges } = fixture('defillama-stablecoin-chains');
    const clock = new ManualClock(recordedAt.getTime());
    const source = new DefiLlamaStablecoinChains({ http: http(replayFetch(exchanges), clock), clock });
    const figures = await source.metrics();
    expect([...subjects(figures)].slice(0, 3)).toEqual(['Ethereum', 'Tron', 'Solana']);
    expect(subjects(figures).size).toBe(8);
    expect(figures.filter((f) => f.subject === 'Ethereum')).toHaveLength(31);
    expect(await source.metrics()).toEqual([]);
  });
});
