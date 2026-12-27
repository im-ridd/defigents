import { ichimokuResponse, operatorIchimokuResponse } from '@defigents/api-contract';
import { decimal, type PerpBook, type PerpQuote } from '@defigents/core';
import type { FundingTrialRow } from '@defigents/db';
import {
  IchimokuTrial,
  InvalidIchimokuTrialError,
  newIchimokuTrial,
  parseIchimokuConfig,
  type CoinView,
} from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { IchimokuService } from './ichimoku-service.ts';

const HOUR = 3_600_000;
const MIDNIGHT = Date.UTC(2026, 11, 28);
const ID = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f';
const CONFIG = { kind: 'ichimoku', capital: '1000' };

const session = (userId = 'operator-user'): SessionContext => ({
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
  createdAt: new Date(MIDNIGHT - 10 * HOUR),
  steppedAt: null,
  stoppedAt: null,
  ...change,
});

const view = (coin: string, change: Partial<CoinView> = {}): CoinView => ({
  coin,
  listed: true,
  volume: 1e7,
  close: 100,
  kijun: 90,
  range: 5,
  side: 'long',
  missing: [],
  since: 1,
  ...change,
});

/** In the order of their volume, as the worker leaves them. */
const COINS: readonly CoinView[] = [
  view('BTC', { volume: 9e9, since: 48 }),
  view('ETH', { volume: 5e9, missing: ['chikou'], since: 0 }),
  view('LIT', { volume: 3e8 }),
  view('ADA', { volume: 2e8, side: 'short', kijun: 110 }),
  view('VVV', { volume: 1e8, missing: ['cloud', 'kijun'], since: 0 }),
  // Read only because it was held: out of the most traded.
  view('OLD', { volume: 1e3, listed: false, since: 30 }),
];
const QUOTES = new Map<string, PerpQuote>(
  COINS.map(({ coin }) => [
    coin,
    { venue: 'hyperliquid', coin, mark: decimal('100'), funding: decimal('0'), volume24h: decimal('1000000') },
  ]),
);
const BOOK: PerpBook = {
  bids: [{ price: decimal('99.9'), size: decimal('1000') }],
  asks: [{ price: decimal('100.1'), size: decimal('1000') }],
};

/** One that opened the two new signals of the midnight, LIT long and ADA short. */
function openedRow(): FundingTrialRow {
  const config = parseIchimokuConfig(CONFIG);
  const state = newIchimokuTrial(config, MIDNIGHT - 10 * HOUR);
  const trial = new IchimokuTrial(state, config);
  const now = MIDNIGHT + 60_000;
  trial.review({ day: MIDNIGHT, coins: COINS, unread: [] });
  for (const signal of trial.signals(now)) trial.open(signal, QUOTES, BOOK, now);
  return rowOf({ state: JSON.parse(JSON.stringify(state)) as unknown, steppedAt: new Date(now) });
}

function service(row: FundingTrialRow | undefined, now = MIDNIGHT + 2 * HOUR) {
  const steps: string[] = [];
  const started: unknown[] = [];
  let current = row;
  const all = () => (current === undefined ? [] : [current]);
  const ichimoku = new IchimokuService({
    trials: {
      recent: () => Promise.resolve(all()),
      open: () => Promise.resolve(all().filter((r) => r.status !== 'stopped')),
      one: () => Promise.resolve(current),
      curve: () => Promise.resolve([]),
      log: () => Promise.resolve([]),
      start: (id, config) => {
        started.push(config);
        current = rowOf({ id, config, createdAt: new Date(now) });
        return Promise.resolve(true);
      },
      stop: () => {
        if (current !== undefined) current = { ...current, status: 'stopping' };
        return Promise.resolve(true);
      },
    },
    stepper: {
      step: (id, after) => {
        steps.push(`${after} ${id}`);
        return Promise.resolve();
      },
    },
    isOperator: (userId) => Promise.resolve(userId === 'operator-user'),
    newId: () => ID,
    now: () => new Date(now),
  });
  return { ichimoku, steps, started };
}

describe('the Ichimoku trials of the operator', () => {
  it('starts one and has the worker step it at once', async () => {
    const { ichimoku, steps, started } = service(undefined);
    const summary = await ichimoku.start(session(), { capital: '1000' });
    expect(summary).toMatchObject({ status: 'running', equity: '1000', tradingSince: null, crowdedOut: 0 });
    expect(started).toEqual([CONFIG]);
    expect(steps).toEqual([`start ${ID}`]);
  });

  it('says the first night it can open something: the one just gone in its first hours, or the next', async () => {
    const firstAt = async (now: number) => {
      const { ichimoku } = service(undefined, now);
      const { firstReviewAt } = await ichimoku.overview(session());
      const { nextReviewAt } = await ichimoku.start(session(), { capital: '1000' });
      expect(nextReviewAt).toBe(firstReviewAt);
      return firstReviewAt;
    };
    expect(await firstAt(MIDNIGHT + 2 * HOUR)).toBe('2026-12-28T00:00:00.000Z');
    expect(await firstAt(MIDNIGHT + 15 * HOUR)).toBe('2026-12-29T00:00:00.000Z');
  });

  it('refuses a capital out of its bounds and a second one', async () => {
    const start = (row: FundingTrialRow | undefined, capital: string) =>
      service(row).ichimoku.start(session(), { capital });
    await expect(start(undefined, '999')).rejects.toThrow(InvalidIchimokuTrialError);
    await expect(start(undefined, '999')).rejects.toThrow('from 1000 to 5000 USDC');
    await expect(start(rowOf(), '1000')).rejects.toThrow('already open');
  });

  it('shows what it holds, with both prices that close it', async () => {
    const page = await service(openedRow()).ichimoku.trial(session(), ID);
    expect(ichimokuResponse.parse(page)).toEqual(page);
    expect(page).toMatchObject({
      tradingSince: '2026-12-28T00:01:00.000Z',
      nextReviewAt: '2026-12-29T00:00:00.000Z',
      lookedOn: '2026-12-28T00:00:00.000Z',
      long: 1,
      short: 1,
    });
    // Three ranges of 5 from the price each was taken at.
    expect(page.positions).toMatchObject([
      { coin: 'LIT', side: 'long', entry: '100.1', stop: '85.1', kijun: 90 },
      { coin: 'ADA', side: 'short', entry: '99.9', stop: '114.9', kijun: 110 },
    ]);
  });

  it('lists the coins by the conditions they meet, the new signals first', async () => {
    const { coins } = await service(openedRow()).ichimoku.trial(session(), ID);
    expect(coins.map((c) => c.coin)).toEqual(['LIT', 'ADA', 'BTC', 'ETH', 'VVV']);
    expect(coins.filter((c) => c.held).map((c) => c.coin)).toEqual(['LIT', 'ADA']);
    expect(coins[3]).toEqual({
      coin: 'ETH',
      side: 'long',
      missing: ['chikou'],
      since: 0,
      close: 100,
      kijun: 90,
      held: false,
    });
  });

  it('has no next look once it was stopped', async () => {
    const { ichimoku, steps } = service(openedRow());
    expect(await ichimoku.stop(session(), ID)).toMatchObject({ status: 'stopping', nextReviewAt: null });
    expect(steps).toEqual([`stop ${ID}`]);
  });

  it('is not there for anybody else', async () => {
    const { ichimoku } = service(rowOf());
    const other = session('someone');
    await expect(ichimoku.overview(other)).rejects.toThrow(NotFoundError);
    await expect(ichimoku.start(other, { capital: '1000' })).rejects.toThrow(NotFoundError);
    await expect(ichimoku.stop(other, ID)).rejects.toThrow(NotFoundError);
    await expect(ichimoku.trial(other, ID)).rejects.toThrow(NotFoundError);
    const overview = await ichimoku.overview(session());
    expect(operatorIchimokuResponse.parse(overview)).toEqual(overview);
    expect(overview).toMatchObject({ available: true, capital: { min: 1000, max: 5000 } });
  });
});
