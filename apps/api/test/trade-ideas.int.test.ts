import {
  tradeIdeaDetail,
  tradeIdeasResponse,
  type CreateInviteResponse,
  type TradeIdeaDetail,
} from '@defigents/api-contract';
import { allOpenTradeIdeas, followTradeIdea, openTradeIdea } from '@defigents/db';
import type { ReadVenueCandlesData } from '@defigents/jobs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { noVenueGateway, type VenueGateway } from '../src/agents/venue-gateway.ts';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const HOUR = 3_600_000;
const H4 = 4 * HOUR;
/** A candle that closed five minutes ago. */
const AT = Date.now() - HOUR / 12;

let t: TestApp;
let alice: TestClient;
let bob: TestClient;
/** The price now; null when Hyperliquid does not answer. */
let price: string | null = '2980';
const reads: ReadVenueCandlesData[] = [];

const gateway: VenueGateway = {
  ...noVenueGateway,
  candles: (data) => {
    reads.push(data);
    if (price === null) return noVenueGateway.candles(data);
    return Promise.resolve({
      candles: [
        { start: data.from, open: '3100', high: '3110', low: '3090', close: '3100' },
        { start: data.to, open: '3100', high: '3110', low: price, close: price },
      ],
    });
  },
};

/** Writes an idea down as the worker does, and gives back its id. */
async function suggested(coin: string, side: 'long' | 'short' = 'short', at = AT): Promise<string> {
  const { db } = t.database;
  await openTradeIdea(db, {
    signal: 'range-break',
    coin,
    side,
    at: new Date(at),
    entry: '2985',
    stop: side === 'short' ? '3105' : '2865',
    target: side === 'short' ? '2805' : '3165',
    until: new Date(at + 72 * H4),
    trailing: null,
    // As written before Bitcoin's day was among the facts.
    facts: { range: { top: 3200, bottom: 3000, from: at - 36 * H4 }, volume: 2, btcSwings: 'agitated' },
    progress: { through: AT, stop: 3105, best: 2985, atr: null },
  });
  const row = (await allOpenTradeIdeas(db)).find((r) => r.coin === coin);
  if (row === undefined) throw new Error('not written');
  return row.id;
}

beforeAll(async () => {
  t = await startApp({}, { venueGateway: gateway });
  alice = (await setupAccount(t.app, 'Alice ideas')).client;
  const invite = (await alice.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob ideas')).client;
});

afterAll(async () => {
  await t.close();
});

function bodyOf<T>(response: ApiResponse, schema: ZodType<T>): T {
  expect(response.status, JSON.stringify(response.body).slice(0, 500)).toBe(200);
  return schema.parse(response.body);
}

const read = async (id: string): Promise<TradeIdeaDetail> =>
  bodyOf(await alice.get(`/api/trade-ideas/${id}`), tradeIdeaDetail);
const choose = (id: string, choice: string): Promise<ApiResponse> =>
  alice.post(`/api/trade-ideas/${id}/choice`, { choice });

describe('trade ideas (Agents 14, ADR 0064)', () => {
  it('are only for the operator', async () => {
    const id = await suggested('BNB');
    for (const response of await Promise.all([
      bob.get('/api/trade-ideas'),
      bob.get(`/api/trade-ideas/${id}`),
      bob.post(`/api/trade-ideas/${id}/choice`, { choice: 'take' }),
    ])) {
      expect(response.status).toBe(404);
    }
    expect((await alice.get('/api/trade-ideas/7d1f3a52-5c39-4a0e-9d9d-0f2f0a4f4a11')).status).toBe(404);
  });

  it('show the plan, the reasons and the chart around it', async () => {
    const id = await suggested('ETH');
    reads.length = 0;
    const detail = await read(id);
    expect(detail).toMatchObject({
      idea: { headline: 'ETH broke out of its range', side: 'short', entry: '2985', choice: null, end: null },
      what: 'Range 3,000 – 3,200, held for 6 days. Closed at 2,985.',
      range: { top: 3200, bottom: 3000 },
      price: '2980',
      trail: null,
      timing: 'open',
    });
    // BNB, of the test before.
    expect(detail.against).toContain('1 other short idea is open: together they are almost one bet');
    expect(reads).toMatchObject([
      { market: 'venue:hyperliquid/perp:ETH', network: 'mainnet', interval: '4h', from: AT - 80 * H4 },
    ]);
  });

  it('take a choice once, only while the price is still near', async () => {
    const id = await suggested('SOL');
    price = '2900';
    expect((await read(id)).timing).toBe('moved');
    const late = await choose(id, 'take');
    expect([late.status, errorCode(late)]).toEqual([409, 'IDEA_CLOSED']);
    price = null;
    expect(await read(id)).toMatchObject({ candles: [], price: null, timing: 'open' });
    expect(errorCode(await choose(id, 'take'))).toBe('IDEA_PRICE_UNKNOWN');
    price = '2990';
    // Two devices at once: one choice is made.
    const both = await Promise.all([choose(id, 'take'), choose(id, 'pass')]);
    expect(both.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
    const { idea, timing } = await read(id);
    // Taken, it can still be ordered.
    expect(timing).toBe('open');
    expect((await choose(id, idea.choice === 'take' ? 'pass' : 'take')).status).toBe(409);
    expect((await read(id)).idea.choice).toBe(idea.choice);
    price = '2900';
    expect((await read(id)).timing).toBe('moved');
    price = '2990';
  });

  it('tell how far behind the price their stop follows', async () => {
    const { db } = t.database;
    await openTradeIdea(db, {
      signal: 'breakout',
      coin: 'BTC',
      side: 'long',
      at: new Date(AT),
      entry: '3000',
      stop: '2960',
      target: null,
      until: null,
      trailing: 6,
      facts: { range: null, volume: 2, btcSwings: 'calm', btcDay: 0.01 },
      progress: { through: AT, stop: 2960, best: 3000, atr: 20 },
    });
    const id = (await allOpenTradeIdeas(db)).find((r) => r.signal === 'breakout')?.id ?? '';
    expect(await read(id)).toMatchObject({ trail: '120', idea: { target: null, until: null } });
  });

  it('take none after a candle, and go on being followed', async () => {
    const id = await suggested('XRP', 'long', AT - H4);
    expect((await read(id)).timing).toBe('over');
    expect(errorCode(await choose(id, 'pass'))).toBe('IDEA_CLOSED');
  });

  it('keep the record of what was taken, passed and not answered', async () => {
    const { db } = t.database;
    const taken = await suggested('ADA');
    const passed = await suggested('LINK');
    const missed = await suggested('DOGE');
    bodyOf(await choose(taken, 'take'), tradeIdeaDetail);
    bodyOf(await choose(passed, 'pass'), tradeIdeaDetail);
    const at = new Date(AT + H4);
    const progress = { through: at.getTime(), stop: 3105, best: 2805, atr: null };
    await followTradeIdea(db, taken, progress, { ending: 'target', at, exit: '2805', result: 1.46 });
    await followTradeIdea(db, passed, progress, { ending: 'stop', at, exit: '3105', result: -1.04 });
    await followTradeIdea(db, missed, progress, { ending: 'stop', at, exit: '3105', result: -1.04 });

    const { open, ended, record, signals } = bodyOf(await alice.get('/api/trade-ideas'), tradeIdeasResponse);
    expect(open.map((i) => i.id)).not.toContain(taken);
    expect(ended.find((i) => i.id === taken)).toMatchObject({
      choice: 'take',
      end: { ending: 'target', result: 1.46 },
    });
    expect(record).toMatchObject({
      all: { count: 3, won: 1 },
      taken: { count: 1, won: 1, average: 1.46 },
      passed: { count: 1, won: 0, average: -1.04 },
      unanswered: { count: 1 },
      verdict: 'waiting',
      needs: { ended: 200, each: 60 },
    });
    expect(signals[0]).toMatchObject({ name: 'Out of a sideways range', timeframe: '4h', coins: 30, count: 3 });
    expect(await read(taken)).toMatchObject({ price: null, timing: 'over' });
    expect((await read(missed)).timing).toBe('over');
  });
});
