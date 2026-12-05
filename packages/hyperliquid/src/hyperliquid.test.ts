import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HYPERLIQUID, perpAssetId, traderAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describePerpAccountReaderContract,
  describeTraderLeaderboardContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidAccounts, HyperliquidLeaderboard } from './adapters.ts';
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
