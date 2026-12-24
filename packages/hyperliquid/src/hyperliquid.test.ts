import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HYPERLIQUID, perpAssetId, traderAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeMarketMetricsContract,
  describePerpAccountReaderContract,
  describePerpQuoteContract,
  describeTraderLeaderboardContract,
  describeVaultListContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidAccounts, HyperliquidLeaderboard, HyperliquidVaults } from './adapters.ts';
import { HyperliquidMarket, MARKET_COINS } from './market.ts';
import { HyperliquidPerps } from './perp-quotes.ts';
import { FILLS_PER_PAGE, HyperliquidApi, MAX_FILLS } from './api.ts';
import { HLP_STRATEGY } from './test-addresses.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE, WeightBudget } from './weight.ts';

function read(name: string): unknown {
  return parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8'));
}

function api(
  fetch: FetchFn,
  clock: Clock = new ManualClock(),
  perMinute = HYPERLIQUID_WEIGHT_PER_MINUTE,
): HyperliquidApi {
  const gate = (service: string): ProviderGate => new ProviderGate(service, DEFAULT_GATE_POLICY, { clock });
  return new HyperliquidApi({
    info: new HttpClient(gate('hyperliquid'), { fetch }),
    stats: new HttpClient(gate('hyperliquid-stats'), { fetch }),
    budget: new WeightBudget(perMinute, clock),
  });
}

const accountFixture = read('hyperliquid-account.json') as { since: string; exchanges: RecordedExchange[] };
const address = traderAddress(HLP_STRATEGY);

describePerpAccountReaderContract('HyperliquidAccounts', {
  create: (fetch, clock) => new HyperliquidAccounts({ id: 'hyperliquid', api: api(fetch, clock), clock }),
  fixtures: accountFixture.exchanges,
  address,
  since: new Date(accountFixture.since),
});

describeTraderLeaderboardContract('HyperliquidLeaderboard', {
  create: (fetch, clock) => new HyperliquidLeaderboard({ id: 'hyperliquid-leaderboard', api: api(fetch, clock) }),
  fixtures: read('hyperliquid-leaderboard.json') as RecordedExchange[],
});

describeVaultListContract('HyperliquidVaults', {
  create: (fetch, clock) => new HyperliquidVaults({ id: 'hyperliquid-vaults', api: api(fetch, clock) }),
  fixtures: read('hyperliquid-vaults.json') as RecordedExchange[],
});

describePerpQuoteContract('HyperliquidPerps', {
  create: (fetch, clock) => new HyperliquidPerps({ api: api(fetch, clock) }),
  fixtures: read('hyperliquid-perps.json') as RecordedExchange[],
  coin: 'SOL',
  tapeFrom: 1_798_042_320_000,
});

it('quotes the coins counted by the thousand only for who asks for every market', async () => {
  const fetch = replayFetch(read('hyperliquid-perps.json') as RecordedExchange[]);
  const coinsOf = async (perps: HyperliquidPerps): Promise<string[]> => (await perps.quotes()).map((q) => q.coin);
  const [single, every] = [
    await coinsOf(new HyperliquidPerps({ api: api(fetch) })),
    await coinsOf(new HyperliquidPerps({ api: api(fetch), everyMarket: true })),
  ];
  expect(single).not.toContain('kPEPE');
  expect(every.filter((coin) => !single.includes(coin))).toEqual(['kPEPE', 'kSHIB']);
});

function rawFill(time: number, coin = 'BTC'): Record<string, unknown> {
  return {
    coin,
    px: '100.5',
    sz: '0.1',
    side: 'B',
    time,
    startPosition: '0',
    dir: 'Open Long',
    closedPnl: '0.0',
    fee: '0.01',
    oid: time,
    hash: '0x0',
    crossed: true,
    feeToken: 'USDC',
  };
}

/** Answers `userFillsByTime` with `perPage` fills starting at the asked time, and counts the calls. */
function pagedFills(perPage: (call: number) => number): { fetch: FetchFn; starts: number[] } {
  const starts: number[] = [];
  const fetch: FetchFn = (_url, init) => {
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as { startTime: number };
    starts.push(body.startTime);
    const count = perPage(starts.length);
    return Promise.resolve(
      jsonResponse(
        200,
        Array.from({ length: count }, (_, i) => rawFill(body.startTime + i)),
      ),
    );
  };
  return { fetch, starts };
}

describe('HyperliquidAccounts', () => {
  it('pages through fills from the last time seen', async () => {
    const { fetch, starts } = pagedFills((call) => (call === 1 ? FILLS_PER_PAGE : 3));
    const page = await new HyperliquidAccounts({ id: 'hyperliquid', api: api(fetch) }).fills(address, new Date(1000));
    expect(starts).toEqual([1000, 1000 + FILLS_PER_PAGE]);
    expect(page.fills).toHaveLength(FILLS_PER_PAGE + 3);
    expect(page.truncated).toBe(false);
  });

  it('stops at the fills the venue keeps and says the page is truncated', async () => {
    const { fetch, starts } = pagedFills(() => FILLS_PER_PAGE);
    const page = await new HyperliquidAccounts({ id: 'hyperliquid', api: api(fetch) }).fills(address, new Date(0));
    expect(starts).toHaveLength(MAX_FILLS / FILLS_PER_PAGE);
    expect(page.truncated).toBe(true);
  });

  it('leaves spot pairs out and writes HIP-3 markets with a dot', async () => {
    const fetch: FetchFn = () =>
      Promise.resolve(jsonResponse(200, [rawFill(1, '@107'), rawFill(2, 'PURR/USDC'), rawFill(3, 'xyz:TSLA')]));
    const page = await new HyperliquidAccounts({ id: 'hyperliquid', api: api(fetch) }).fills(address, new Date(0));
    expect(page.fills.map((f) => f.asset)).toEqual([perpAssetId(HYPERLIQUID, 'xyz:TSLA')]);
  });
});

describe('HyperliquidLeaderboard', () => {
  it('skips rows that do not match, keeps the others', async () => {
    const good = {
      ethAddress: '0xABCDEF0000000000000000000000000000000001',
      accountValue: '100.5',
      displayName: null,
      windowPerformances: [['month', { pnl: '-5', roi: '0.01', vlm: '1000' }]],
    };
    const fetch: FetchFn = () =>
      Promise.resolve(
        jsonResponse(200, { leaderboardRows: [good, { ethAddress: 'nope' }, { ...good, ethAddress: 'x' }] }),
      );
    const entries = await new HyperliquidLeaderboard({ id: 'hl', api: api(fetch) }).leaderboard();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      address: '0xabcdef0000000000000000000000000000000001',
      windows: { month: { pnl: '-5', roi: '0.01', volume: '1000' }, day: { pnl: '0' } },
    });
  });
});

describe('HyperliquidVaults', () => {
  const row = (address: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    apr: 0.123456789,
    pnls: [],
    summary: {
      name: ' Growi HF ',
      vaultAddress: address,
      leader: '0x00000000000000000000000000000000000000AA',
      tvl: '150000.5',
      isClosed: false,
      relationship: { type: 'normal' },
      ...extra,
    },
  });

  it('keeps open vaults once, without HLP strategies, closed vaults or odd rows', async () => {
    const open = '0xABCDEF0000000000000000000000000000000001';
    const rows = [
      row(open),
      row(open),
      row('0xabcdef0000000000000000000000000000000002', { isClosed: true }),
      row('0xabcdef0000000000000000000000000000000003', { relationship: { type: 'child' } }),
      row('nope'),
      { apr: 'x' },
    ];
    const fetch: FetchFn = () => Promise.resolve(jsonResponse(200, rows));
    const vaults = await new HyperliquidVaults({ id: 'hl', api: api(fetch) }).vaults();
    expect(vaults).toEqual([
      {
        address: '0xabcdef0000000000000000000000000000000001',
        name: 'Growi HF',
        leader: '0x00000000000000000000000000000000000000aa',
        tvl: '150000.5',
        apr: '0.1235',
      },
    ]);
  });
});

describe('WeightBudget', () => {
  it('waits for the oldest weight to leave the minute when the budget is full', async () => {
    const clock = new ManualClock(0);
    const budget = new WeightBudget(100, clock);
    await budget.reserve(60);
    budget.charge(30);
    expect(budget.usedInLastMinute()).toBe(90);
    await budget.reserve(20);
    expect(clock.sleeps).toEqual([60_000]);
    expect(budget.usedInLastMinute()).toBe(20);
  });

  it('never asks for more than the whole budget', async () => {
    const clock = new ManualClock(0);
    const budget = new WeightBudget(50, clock);
    await budget.reserve(500);
    expect(budget.usedInLastMinute()).toBe(50);
    expect(clock.sleeps).toEqual([]);
  });
});

const marketFixture = read('hyperliquid-market.json') as { recordedAt: string; exchanges: RecordedExchange[] };
const marketAt = new Date(marketFixture.recordedAt);
const market = (fetch: FetchFn, clock: Clock = new ManualClock(marketAt.getTime())): HyperliquidMarket =>
  new HyperliquidMarket({ id: 'hyperliquid-market', api: api(fetch, clock), clock });

describeMarketMetricsContract('HyperliquidMarket', {
  create: (fetch, clock) => market(fetch, clock),
  fixtures: marketFixture.exchanges,
  recordedAt: marketAt,
  metrics: ['price', 'price-change-24h', 'funding', 'open-interest', 'volume-24h'],
});

describe('HyperliquidMarket', () => {
  it('describes the most traded coins, and the funding of Binance and Bybit per hour', async () => {
    const figures = await market(replayFetch(marketFixture.exchanges)).metrics();
    const prices = figures.filter((f) => f.metric === 'price');
    // The fixture keeps 60 coins, a few of them delisted: the 40 most traded of the others.
    expect(prices.length).toBeGreaterThan(30);
    expect(prices.length).toBeLessThanOrEqual(MARKET_COINS);
    expect(prices.map((p) => p.subject)).toContain('BTC');
    const venues = new Set(figures.filter((f) => f.metric === 'funding').map((f) => f.venue));
    expect(venues).toEqual(new Set(['hyperliquid', 'binance', 'bybit']));
  });

  it('values the open interest at the mark price and works out the 24-hour change', async () => {
    const body = [
      { universe: [{ name: 'BTC' }, { name: 'OLD', isDelisted: true }] },
      [
        { funding: '0.0000125', openInterest: '2', prevDayPx: '40000', dayNtlVlm: '10', markPx: '44000' },
        { funding: '0', openInterest: '1', prevDayPx: '1', dayNtlVlm: '99', markPx: '1' },
      ],
    ];
    const fundings = [
      [
        'BTC',
        [
          ['BinPerp', { fundingRate: '0.0001', fundingIntervalHours: 4 }],
          ['BybitPerp', null],
        ],
      ],
    ];
    const fetch: FetchFn = (_url, init) => {
      const request = typeof init.body === 'string' ? init.body : '';
      return Promise.resolve(jsonResponse(200, request.includes('predictedFundings') ? fundings : body));
    };

    const figures = await market(fetch).metrics();
    const value = (venue: string, metric: string): string | undefined =>
      figures.find((f) => f.venue === venue && f.metric === metric)?.value;
    expect(figures.every((f) => f.subject === 'BTC')).toBe(true);
    expect(value('hyperliquid', 'open-interest')).toBe('88000');
    expect(value('hyperliquid', 'price-change-24h')).toBe('0.1');
    expect(value('binance', 'funding')).toBe('0.000025');
    expect(value('bybit', 'funding')).toBeUndefined();
  });
});
