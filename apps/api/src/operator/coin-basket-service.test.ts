import { coinBasketResponse, coinBasketSummary, operatorCoinBasketsResponse } from '@defigents/api-contract';
import { decimal, type PerpBook, type PerpQuote } from '@defigents/core';
import type { FundingEquityRow, FundingEventRow, FundingTrialRow } from '@defigents/db';
import { CoinBasket, InvalidCoinBasketError, newCoinBasket, parseCoinBasketConfig } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { CoinBasketService, type CoinBaskets } from './coin-basket-service.ts';

const OPERATOR = 'operator-user';
/** A Thursday, and the Monday after it. */
const NOW = new Date('2026-12-24T16:20:00Z');
const MONDAY = Date.UTC(2026, 11, 28);
const ID = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f';
const BODY = { capital: '1000' };
const CONFIG = { kind: 'coin-basket', ...BODY };

const session = (userId: string): SessionContext => ({
  sessionId: 's',
  userId,
  method: 'passkey',
  expiresAt: new Date('2027-01-01T00:00:00Z'),
  reauthAt: null,
});

const rowOf = (change: Partial<FundingTrialRow> = {}): FundingTrialRow => ({
  id: ID,
  config: CONFIG,
  status: 'running',
  state: null,
  createdAt: NOW,
  steppedAt: null,
  stoppedAt: null,
  ...change,
});

const COINS = Array.from({ length: 15 }, (_, i) => `C${String(i).padStart(2, '0')}`);
const quotesAt = (mark: string): Map<string, PerpQuote> =>
  new Map(
    COINS.map((coin) => [
      coin,
      { venue: 'hyperliquid', coin, mark: decimal(mark), funding: decimal('0'), volume24h: decimal('10000000') },
    ]),
  );
const BOOK: PerpBook = {
  bids: [{ price: decimal('99.9'), size: decimal('1000') }],
  asks: [{ price: decimal('100.1'), size: decimal('1000') }],
};

/** A basket that ranked fifteen coins on the Monday, five on each side, and has seen every price go up 1%. */
function rankedRow(change: Partial<FundingTrialRow> = {}): FundingTrialRow {
  const config = parseCoinBasketConfig(CONFIG);
  const state = newCoinBasket(config, NOW.getTime());
  const basket = new CoinBasket(state, config);
  const coins = COINS.map((coin, i) => ({
    coin,
    volume: 1e7,
    volatility: 0.05,
    funding: decimal((i / 1000).toFixed(3)),
  }));
  const targets = basket.review({ monday: MONDAY, coins, unread: [] }, quotesAt('100'), MONDAY + 60_000);
  for (const target of targets) basket.trade(target, BOOK, MONDAY + 60_000);
  basket.follow(quotesAt('101'), MONDAY + 120_000);
  basket.measure();
  return rowOf({ state: JSON.parse(JSON.stringify(state)) as unknown, steppedAt: NOW, ...change });
}

interface Options {
  readonly row?: FundingTrialRow | undefined;
  readonly full?: boolean;
  readonly noWorker?: boolean;
  readonly now?: Date;
  readonly events?: FundingEventRow[];
  readonly curve?: FundingEquityRow[];
}

function service(options: Options = {}) {
  const calls: string[] = [];
  const started: unknown[] = [];
  let row = options.row;
  const all = () => (row === undefined ? [] : [row]);
  const baskets: CoinBaskets = {
    recent: () => Promise.resolve(all()),
    open: () => Promise.resolve(all().filter((r) => r.status !== 'stopped')),
    one: () => Promise.resolve(row),
    curve: () => Promise.resolve(options.curve ?? []),
    log: () => Promise.resolve(options.events ?? []),
    start: (id, config) => {
      calls.push(`start ${id}`);
      if (options.full === true) return Promise.resolve(false);
      started.push(config);
      row = rowOf({ id, config });
      return Promise.resolve(true);
    },
    stop: () => {
      const running = row?.status === 'running';
      if (row !== undefined && running) row = { ...row, status: 'stopping' };
      return Promise.resolve(running);
    },
  };
  const stepper = {
    step: (id: string, after: string) => {
      calls.push(`step after ${after} ${id}`);
      return Promise.resolve();
    },
  };
  return {
    calls,
    started,
    baskets: new CoinBasketService({
      baskets,
      stepper: options.noWorker === true ? undefined : stepper,
      isOperator: (userId) => Promise.resolve(userId === OPERATOR),
      newId: () => ID,
      now: () => options.now ?? NOW,
    }),
  };
}

describe('the baskets of coins of the operator', () => {
  it('starts one, that waits for Monday, and has the worker step it at once', async () => {
    const { baskets, calls, started } = service();
    const summary = await baskets.start(session(OPERATOR), BODY);
    expect(coinBasketSummary.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      id: ID,
      status: 'running',
      capital: '1000',
      equity: '1000',
      result: '0',
      tradingSince: null,
      nextReviewAt: '2026-12-28T00:00:00.000Z',
      passed: 0,
      long: 0,
      short: 0,
      fall: 0,
    });
    // Told apart from a trial and a plan in the tables they share.
    expect(started).toEqual([CONFIG]);
    expect(calls).toEqual([`start ${ID}`, `step after start ${ID}`]);
  });

  it('refuses a capital out of its bounds, a second one and a start without the worker', async () => {
    const start = (options: Options, capital = '1000') =>
      service(options).baskets.start(session(OPERATOR), { capital });
    await expect(start({}, '1,000')).rejects.toThrow(InvalidCoinBasketError);
    await expect(start({}, '1,000')).rejects.toThrow('like 1000');
    await expect(start({}, '499')).rejects.toThrow('from 500 to 5000 USDC');
    await expect(start({ row: rowOf() })).rejects.toThrow('already open');
    await expect(start({ row: rowOf({ status: 'stopping' }) })).rejects.toThrow('already open');
    await expect(start({ row: rowOf({ status: 'stopped' }) })).resolves.toMatchObject({ status: 'running' });
    await expect(start({ full: true })).rejects.toThrow('stop one first');
    await expect(start({ noWorker: true })).rejects.toThrow('not reachable');
  });

  it('shows both sides, what they made and the ranking they come from', async () => {
    const { baskets } = service({ row: rankedRow(), now: new Date(MONDAY + 3_600_000) });
    const view = await baskets.basket(session(OPERATOR), ID);
    expect(coinBasketResponse.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      tradingSince: '2026-12-28T00:01:00.000Z',
      nextReviewAt: '2027-01-04T00:00:00.000Z',
      rankedOn: '2026-12-28T00:00:00.000Z',
      long: 5,
      short: 5,
    });
    // Ten orders of 0.8 coins, each 0.1 from the middle, paid 0.045% of what they traded.
    expect([Number(view.crossing), Number(view.fees)]).toEqual([0.8, 0.36]);
    // The longs won what the shorts lost: what is left is the cost.
    expect(Number(view.result)).toBeCloseTo(-1.16);
    expect(view.ranking).toHaveLength(15);
    expect(view.positions.map((p) => p.coin)).toEqual([...COINS.slice(0, 5), ...COINS.slice(10)]);
    // The stop of a new position is counted from the price it was taken at.
    expect(view.positions[0]).toMatchObject({
      side: 'long',
      value: '80.8',
      entry: '100.1',
      mark: '101',
      stop: '50.05',
    });
    expect(view.positions.at(-1)).toMatchObject({ side: 'short', entry: '99.9', stop: '149.85' });
  });

  it('tells the events of a step in order: what was decided, then the orders', async () => {
    const at = new Date(MONDAY);
    const event = (kind: string, message: string, when = at): FundingEventRow => ({ id: ID, at: when, kind, message });
    const events = [
      event('opened', 'Opened B'),
      event('closed', 'Closed C'),
      event('opened', 'Opened A'),
      event('reviewed', 'Ranked 30 coins'),
      event('started', 'Started', NOW),
    ];
    const { baskets } = service({ row: rowOf(), events });
    const view = await baskets.basket(session(OPERATOR), ID);
    const told = ['Ranked 30 coins', 'Closed C', 'Opened A', 'Opened B', 'Started'];
    expect(view.events.map((e) => e.message)).toEqual(told);
  });

  it('sends a curve a chart can show, up to the last hour', async () => {
    const hours = (count: number): FundingEquityRow[] =>
      Array.from({ length: count }, (_, i) => ({
        trialId: ID,
        at: new Date(MONDAY + i * 3_600_000),
        equity: String(1000 + i),
      }));
    const curveOf = async (count: number): Promise<string[]> => {
      const { baskets } = service({ row: rowOf(), curve: hours(count) });
      return (await baskets.basket(session(OPERATOR), ID)).curve.map((p) => p.equity);
    };
    expect(await curveOf(0)).toEqual([]);
    expect(await curveOf(500)).toHaveLength(500);
    const half = await curveOf(26 * 7 * 24);
    expect(half).toHaveLength(486);
    expect(half.at(-1)).toBe(String(1000 + 26 * 7 * 24 - 1));
  });

  it('has no next review once it was stopped, and is stepped once for it', async () => {
    const { baskets, calls } = service({ row: rankedRow() });
    const summary = await baskets.stop(session(OPERATOR), ID);
    expect(summary).toMatchObject({ status: 'stopping', nextReviewAt: null });
    await baskets.stop(session(OPERATOR), ID);
    expect(calls).toEqual([`step after stop ${ID}`]);
  });

  it('is not there for anybody else, nor for one that does not exist', async () => {
    const { baskets } = service({ row: rowOf() });
    const other = session('someone');
    await expect(baskets.overview(other)).rejects.toThrow(NotFoundError);
    await expect(baskets.start(other, BODY)).rejects.toThrow(NotFoundError);
    await expect(baskets.stop(other, ID)).rejects.toThrow(NotFoundError);
    await expect(baskets.basket(other, ID)).rejects.toThrow(NotFoundError);
    await expect(service().baskets.basket(session(OPERATOR), ID)).rejects.toThrow('Trial not found');
    const view = await baskets.overview(session(OPERATOR));
    expect(operatorCoinBasketsResponse.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      available: true,
      capital: { min: 500, max: 5000 },
      firstReviewAt: '2026-12-28T00:00:00.000Z',
    });
  });
});
