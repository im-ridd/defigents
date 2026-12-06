import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WHOLE_MARKET, type MarketMetric } from '@defigents/core';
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
  BinanceFutures,
  BybitAccountRatio,
  DefiLlamaStablecoins,
  DeribitVolatility,
  FearGreedIndex,
  MARKET_MAJORS,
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
    metrics: ['top-trader-long-share', 'account-long-share', 'taker-buy-sell-ratio', 'open-interest'],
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
  'deribit-dvol': {
    create: (fetch: FetchFn, clock: Clock) => new DeribitVolatility({ http: http(fetch, clock), clock }),
    metrics: ['implied-volatility'],
  },
  'defillama-stablecoins': {
    create: (fetch: FetchFn, clock: Clock) => new DefiLlamaStablecoins({ http: http(fetch, clock) }),
    metrics: ['stablecoin-supply'],
  },
  'polymarket-fed': {
    create: (fetch: FetchFn, clock: Clock) => new PolymarketFed({ http: http(fetch, clock), clock }),
    metrics: ['fed-decision'],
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

async function read(file: keyof typeof SOURCES): Promise<readonly MarketMetric[]> {
  const { recordedAt, exchanges } = fixture(file);
  return SOURCES[file].create(replayFetch(exchanges), new ManualClock(recordedAt.getTime())).metrics();
}

const subjects = (figures: readonly MarketMetric[]): Set<string> => new Set(figures.map((f) => f.subject));

describe('market context sources', () => {
  it('reads the crowd of every major on Binance, a day of hours, shares between 0 and 1', async () => {
    const figures = await read('binance-futures');
    expect(subjects(figures)).toEqual(new Set(MARKET_MAJORS));
    const shares = figures.filter((f) => f.metric === 'top-trader-long-share').map((f) => Number(f.value));
    expect(Math.min(...shares)).toBeGreaterThan(0);
    expect(Math.max(...shares)).toBeLessThan(1);
    const btc = figures.filter((f) => f.metric === 'open-interest' && f.subject === 'BTC');
    expect(btc).toHaveLength(25);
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
