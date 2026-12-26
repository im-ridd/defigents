import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clientIdOf,
  orderIdOf,
  decimal,
  HYPERLIQUID,
  perpAssetId,
  VenueRefusedError,
  type Instrument,
  type OrderToFind,
  type OrderType,
  type SignedVenueAction,
  type VenueOrderRequest,
} from '@defigents/core';
import {
  type Clock,
  DEFAULT_GATE_POLICY,
  type FetchFn,
  HttpClient,
  ProviderGate,
  WeightBudget,
} from '@defigents/providers';
import {
  describeMarketStreamContract,
  describeVenueAdapterContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidApi } from './api.ts';
import { HyperliquidExchange } from './exchange.ts';
import { HyperliquidMarketStream } from './stream.ts';
import { HLP_STRATEGY, SPIKE_ACCOUNT, SPIKE_AGENT } from './test-addresses.ts';
import { HyperliquidVenue } from './venue.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE } from './weight.ts';

const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/hyperliquid-engine.json'), 'utf8'),
) as { recordedAt: string; since: string; fundingSince: string; exchanges: RecordedExchange[]; stream: string[] };

const recordedAt = new Date(fixture.recordedAt);
const EXCHANGE = 'https://api.hyperliquid.xyz/exchange';
const INFO = 'https://api.hyperliquid.xyz/info';

function venue(fetch: FetchFn, clock: Clock = new ManualClock(recordedAt.getTime())): HyperliquidVenue {
  const gate = (service: string): ProviderGate =>
    new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock });
  const api = new HyperliquidApi({
    info: new HttpClient(gate('hyperliquid'), { fetch }),
    stats: new HttpClient(gate('hyperliquid-stats'), { fetch }),
    budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE, clock),
  });
  const exchange = new HyperliquidExchange({
    http: new HttpClient(gate('hyperliquid-exchange'), { fetch }),
    network: 'mainnet',
  });
  return new HyperliquidVenue({ id: 'hyperliquid-venue', network: 'mainnet', api, exchange });
}

const recorded = venue(replayFetch(fixture.exchanges));
const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const ENTRY = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b';
const TAKE_PROFIT = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5c';
const STOP = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5d';

describe('HyperliquidVenue reads (recorded on an HLP account)', () => {
  it('lists the perp markets with their index as the id actions use, delisted ones left out', async () => {
    const instruments = await recorded.instruments();
    const btc = instruments.find((i) => i.symbol === 'BTC');
    expect(btc).toMatchObject({ venueRef: '0', lot: '0.00001', minNotional: '10', maxLeverage: 40, kind: 'perp' });
    expect(btc?.price).toEqual({ kind: 'significant', figures: 5, maxDecimals: 1 });
    expect(instruments.some((i) => i.symbol === 'MATIC')).toBe(false);
    expect(instruments.find((i) => i.symbol === 'SOL')?.venueRef).toBe('5');
  });

  it('reads open orders, fills, funding and the account in exact decimals', async () => {
    const open = await recorded.openOrders(HLP_STRATEGY);
    expect(open.length).toBeGreaterThan(0);
    // The vault places orders without client ids: none of them is ours.
    expect(open.every((o) => o.orderId === undefined && o.status === 'open')).toBe(true);
    const fills = await recorded.fills(HLP_STRATEGY, new Date(fixture.since));
    expect(fills.length).toBeGreaterThan(0);
    expect(fills.every((f) => f.kind === 'trade' && /^\d+$/.test(f.id) && /^\d+$/.test(f.venueOrderId))).toBe(true);
    const funding = await recorded.funding(HLP_STRATEGY, new Date(fixture.fundingSince));
    expect(funding.find((p) => p.market === BTC)).toMatchObject({ amount: '0.074466', size: '-0.13112' });
    const account = await recorded.account(HLP_STRATEGY);
    expect(account.equity).toMatch(/^\d+\.\d+$/);
    expect(account.positions.length).toBeGreaterThan(0);
    expect(account.positions.every((p) => !p.size.startsWith('0'))).toBe(true);
  });
});

const instrument: Instrument = {
  venue: HYPERLIQUID,
  market: BTC,
  symbol: 'BTC',
  venueRef: '0',
  kind: 'perp',
  lot: decimal('0.00001'),
  price: { kind: 'significant', figures: 5, maxDecimals: 1 },
  minNotional: decimal('10'),
  maxLeverage: 40,
};

function request(orderId: string, side: 'buy' | 'sell', type: OrderType, reduceOnly = false, parentId?: string) {
  return {
    orderId,
    instrument,
    parentId,
    intent: { venue: HYPERLIQUID, market: BTC, side, size: decimal('0.0002'), type, reduceOnly, bot: null },
  } satisfies VenueOrderRequest;
}

const toFind = (id: string): OrderToFind => ({ id, intent: entry.intent, venueOrderId: null, sendBy: null });

const trigger = (kind: 'take-profit' | 'stop', at: string, worst: string): OrderType => ({
  kind: 'trigger',
  trigger: kind,
  triggerPrice: decimal(at),
  worstPrice: decimal(worst),
});
const entry = request(ENTRY, 'buy', { kind: 'market', worstPrice: decimal('99000') });
const takeProfit = request(TAKE_PROFIT, 'sell', trigger('take-profit', '108000', '107000'), true, ENTRY);
const stop = request(STOP, 'sell', trigger('stop', '88000', '87000'), true, ENTRY);
const breakeven = request(STOP, 'sell', { kind: 'breakeven', afterGainBps: 100, offsetBps: 10 }, true);

describe('HyperliquidVenue actions (built, never signed)', () => {
  const quiet = venue(() => Promise.reject(new Error('no call expected')));

  it('writes an entry with its take profit and stop as one grouped action for the trading key', () => {
    const [action, ...others] = quiet.orderActions([entry, takeProfit, stop], recordedAt);
    expect(others).toEqual([]);
    expect(action?.orderIds).toEqual([ENTRY, TAKE_PROFIT, STOP]);
    expect(action).toMatchObject({ venue: HYPERLIQUID, network: 'mainnet', purpose: 'venue-order', key: 'trading' });
    expect(action?.expiresAt?.getTime()).toBe(recordedAt.getTime() + 20_000);
    expect(action?.action).toEqual({
      type: 'order',
      grouping: 'normalTpsl',
      orders: [
        { a: 0, b: true, p: '99000', s: '0.0002', r: false, t: { limit: { tif: 'Ioc' } }, c: clientIdOf(ENTRY) },
        {
          a: 0,
          b: false,
          p: '107000',
          s: '0.0002',
          r: true,
          t: { trigger: { isMarket: true, triggerPx: '108000', tpsl: 'tp' } },
          c: clientIdOf(TAKE_PROFIT),
        },
        {
          a: 0,
          b: false,
          p: '87000',
          s: '0.0002',
          r: true,
          t: { trigger: { isMarket: true, triggerPx: '88000', tpsl: 'sl' } },
          c: clientIdOf(STOP),
        },
      ],
    });
    const limit = request(ENTRY, 'buy', { kind: 'limit', price: decimal('90000'), timeInForce: 'post-only' });
    expect(quiet.orderActions([limit], recordedAt)[0]?.action).toMatchObject({
      grouping: 'na',
      orders: [{ p: '90000', t: { limit: { tif: 'Alo' } } }],
    });
  });

  it('refuses what it cannot hold: a break-even, children out of place, another market', () => {
    expect(() => quiet.orderActions([breakeven], recordedAt)).toThrow(VenueRefusedError);
    expect(() => quiet.orderActions([takeProfit, entry], recordedAt)).toThrow(/after their entry/);
    const opening = request(TAKE_PROFIT, 'sell', trigger('take-profit', '108000', '107000'), false, ENTRY);
    expect(() => quiet.orderActions([entry, opening], recordedAt)).toThrow(/reduce-only triggers/);
    const eth = { ...entry, instrument: { ...instrument, market: perpAssetId(HYPERLIQUID, 'ETH') } };
    expect(() => quiet.orderActions([eth], recordedAt)).toThrow(/do not match/);
  });

  it('cancels by our client id', () => {
    const [action] = quiet.cancelActions(
      [{ instrument, orderId: ENTRY, type: entry.intent.type, withEntry: false }],
      recordedAt,
    );
    expect(action).toMatchObject({ purpose: 'venue-cancel', key: 'trading' });
    expect(action?.action).toEqual({ type: 'cancelByCloid', cancels: [{ asset: 0, cloid: clientIdOf(ENTRY) }] });
  });
});

describe('HyperliquidVenue answers', () => {
  const [unsigned] = venue(() => Promise.reject(new Error('no call'))).orderActions(
    [entry, takeProfit, stop],
    recordedAt,
  );
  if (!unsigned) throw new Error('no action');
  const expiresAfter = unsigned.expiresAt?.getTime() ?? null;
  const signature = `0x${'1'.repeat(64)}${'2'.repeat(64)}1c`;
  const signed: SignedVenueAction = {
    unsigned,
    action: unsigned.action,
    nonce: 1,
    signature,
    signer: '0xabc',
    expiresAfter,
  };
  const posted = {
    action: unsigned.action,
    nonce: 1,
    signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 28 },
    expiresAfter,
  };
  const answer = (body: unknown): FetchFn =>
    replayFetch([{ request: { method: 'POST', url: EXCHANGE, body: posted }, response: { status: 200, body } }]);

  it('splits the signature and reads each order’s outcome, children waiting for their entry', async () => {
    const outcomes = await venue(
      answer({
        status: 'ok',
        response: {
          type: 'order',
          data: {
            statuses: [
              { filled: { totalSz: '0.0002', avgPx: '97000', oid: 77 } },
              'waitingForFill',
              { error: 'Order has invalid price.' },
            ],
          },
        },
      }),
    ).submit('0xabc', signed);
    expect(outcomes).toEqual([
      { status: 'filled', venueOrderId: '77' },
      { status: 'waiting' },
      { status: 'rejected', reason: 'Order has invalid price.' },
    ]);
  });

  it('tells a refused action from an unreadable answer', async () => {
    await expect(
      venue(answer({ status: 'err', response: 'User or API Wallet 0x1 does not exist.' })).submit('0xabc', signed),
    ).rejects.toBeInstanceOf(VenueRefusedError);
    await expect(
      venue(answer({ status: 'ok', response: { type: 'order', data: { statuses: [{ odd: 1 }] } } })).submit(
        '0xabc',
        signed,
      ),
    ).rejects.toThrow(/invalid-response|exchange status/);
  });

  it('reads an order by client id in its many states', async () => {
    const lookup = (body: unknown): FetchFn =>
      replayFetch([
        {
          request: { method: 'POST', url: INFO, body: { type: 'orderStatus', user: '0xabc', oid: clientIdOf(ENTRY) } },
          response: { status: 200, body },
        },
      ]);
    const order = (status: string) => ({
      status: 'order',
      order: { order: { oid: 9, coin: 'BTC', cloid: clientIdOf(ENTRY) }, status, statusTimestamp: 1 },
    });
    expect(await venue(lookup({ status: 'unknownOid' })).findOrder('0xABC', toFind(ENTRY))).toBeNull();
    expect(await venue(lookup(order('filled'))).findOrder('0xabc', toFind(ENTRY))).toEqual({
      venueOrderId: '9',
      status: 'filled',
      reason: null,
    });
    expect(await venue(lookup(order('triggered'))).findOrder('0xabc', toFind(ENTRY))).toMatchObject({ status: 'open' });
    expect(await venue(lookup(order('canceled'))).findOrder('0xabc', toFind(ENTRY))).toMatchObject({
      status: 'cancelled',
      reason: null,
    });
    expect(await venue(lookup(order('marginCanceled'))).findOrder('0xabc', toFind(ENTRY))).toMatchObject({
      status: 'cancelled',
      reason: 'marginCanceled',
    });
    expect(await venue(lookup(order('minTradeNtlRejected'))).findOrder('0xabc', toFind(ENTRY))).toMatchObject({
      status: 'rejected',
    });
  });
});

describeMarketStreamContract('HyperliquidMarketStream', {
  create: (connect, clock) =>
    new HyperliquidMarketStream({ id: 'hyperliquid-stream', network: 'mainnet', connect, clock }),
  recordedAt,
  markets: [perpAssetId(HYPERLIQUID, 'AAVE'), perpAssetId(HYPERLIQUID, 'ADA')],
  messages: fixture.stream,
});

interface PostedAction {
  readonly action: Record<string, unknown>;
  readonly nonce: number;
  readonly signature: { readonly r: string; readonly s: string; readonly v: number };
  readonly expiresAfter?: number;
}

/** The spike's mainnet run (2026-12-16): two answers of `/exchange` and the reads of its throwaway account. */
const execution = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/hyperliquid-execution.json'), 'utf8'),
) as {
  recordedAt: string;
  since: string;
  known: string;
  unknown: string;
  submitted: RecordedExchange;
  refused: RecordedExchange;
  exchanges: RecordedExchange[];
};

/** A recorded post as the adapter gets it back from the signer. */
function signedOf(exchange: RecordedExchange): SignedVenueAction {
  const posted = exchange.request.body as PostedAction;
  const { r, s, v } = posted.signature;
  return {
    unsigned: {
      venue: HYPERLIQUID,
      network: 'mainnet',
      purpose: 'venue-order',
      key: 'trading',
      action: posted.action,
      orderIds: [],
      expiresAt: posted.expiresAfter === undefined ? null : new Date(posted.expiresAfter),
    },
    action: posted.action,
    nonce: posted.nonce,
    signature: `0x${r.slice(2)}${s.slice(2)}${v.toString(16)}`,
    signer: SPIKE_AGENT,
    expiresAfter: posted.expiresAfter ?? null,
  };
}

const spikeReads = replayFetch(execution.exchanges);
const market = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/hyperliquid-market.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };

describeVenueAdapterContract('HyperliquidVenue', {
  create: (fetch, clock) => venue(fetch, clock),
  recordedAt: new Date(execution.recordedAt),
  instruments: replayFetch(fixture.exchanges),
  marks: replayFetch(market.exchanges),
  orders: [entry, takeProfit, stop],
  unsupported: breakeven,
  submitted: {
    signed: signedOf(execution.submitted),
    fetch: replayFetch([execution.submitted]),
    statuses: ['filled', 'waiting', 'waiting'],
  },
  refused: { signed: signedOf(execution.refused), fetch: replayFetch([execution.refused]) },
  account: { address: SPIKE_ACCOUNT, since: new Date(execution.since), fetch: spikeReads },
  lookup: { fetch: spikeReads, known: toFind(execution.known), unknown: toFind(execution.unknown) },
});

describe("HyperliquidVenue's own trailing stop", () => {
  const trail = (over: Partial<Extract<OrderType, { kind: 'trailing' }>> = {}): OrderType => ({
    kind: 'trailing',
    distance: { unit: 'bps', value: 100 },
    activationPrice: null,
    ...over,
  });
  const quiet = venue(() => Promise.reject(new Error('no call expected')));
  const order = request(STOP, 'sell', trail(), true);
  /** As the venue listed the one of the spike run on 2026-12-16. */
  const PLACED = 1_797_376_190_377;
  const ENDED = 1_797_376_204_776;
  const row = {
    coin: 'BTC',
    side: 'A',
    limitPx: '40036.0',
    sz: '0.0002',
    oid: 635841486210,
    timestamp: PLACED,
    triggerCondition: 'Activation immediate, retracement 1%, best 44933',
    isTrigger: true,
    triggerPx: '44483.7',
    children: [],
    isPositionTpsl: false,
    reduceOnly: true,
    orderType: 'Trailing Stop Market',
    origSz: '0.0002',
    tif: null,
    cloid: null,
  };
  const past = (status: string, statusTimestamp = ENDED, over: object = {}): object => ({
    order: { ...row, ...over },
    status,
    statusTimestamp,
  });
  const lost: OrderToFind = { id: STOP, intent: order.intent, venueOrderId: null, sendBy: new Date(PLACED + 20_000) };
  const answered: OrderToFind = { ...lost, venueOrderId: '635841486210' };

  /** A venue that answers each kind of reading with this. */
  function reading(answers: Record<string, unknown>, asked: unknown[] = []): HyperliquidVenue {
    return venue((url, init) => {
      expect(url).toBe(INFO);
      const body = JSON.parse(init.body as string) as { type: string };
      asked.push(body);
      return body.type in answers
        ? Promise.resolve(new Response(JSON.stringify(answers[body.type]), { status: 200 }))
        : Promise.reject(new Error(`no answer for ${body.type}`));
    });
  }

  it('is an action of its own, by a share or an amount, at once or from a price on', () => {
    const later = request(
      TAKE_PROFIT,
      'buy',
      trail({ distance: { unit: 'price', value: decimal('500') }, activationPrice: decimal('90000') }),
      true,
    );
    const actions = quiet.orderActions([order, later], recordedAt);
    expect(actions.map((a) => a.orderIds)).toEqual([[STOP], [TAKE_PROFIT]]);
    expect(actions.map((a) => a.action)).toEqual([
      {
        type: 'trailingStop',
        asset: 0,
        isBuy: false,
        sz: '0.0002',
        reduceOnly: true,
        retracement: { pct: '1%' },
        activationPx: null,
      },
      {
        type: 'trailingStop',
        asset: 0,
        isBuy: true,
        sz: '0.0002',
        reduceOnly: true,
        retracement: { px: '500' },
        activationPx: '90000',
      },
    ]);
    const opening = request(STOP, 'sell', trail());
    expect(() => quiet.orderActions([opening], recordedAt)).toThrow(VenueRefusedError);
    const attached = request(STOP, 'sell', trail(), true, ENTRY);
    expect(() => quiet.orderActions([entry, attached], recordedAt)).toThrow(/on its own/);
  });

  it('is cancelled by the id the venue gave, next to the others by ours', () => {
    const one = { instrument, withEntry: false };
    const actions = quiet.cancelActions(
      [
        { ...one, orderId: STOP, type: trail(), venueOrderId: '635841486210' },
        { ...one, orderId: ENTRY, type: entry.intent.type },
        { ...one, orderId: TAKE_PROFIT, type: trail(), venueOrderId: null },
      ],
      recordedAt,
    );
    expect(actions.map((a) => [a.orderIds, a.action])).toEqual([
      [[ENTRY], { type: 'cancelByCloid', cancels: [{ asset: 0, cloid: clientIdOf(ENTRY) }] }],
      [[STOP], { type: 'cancel', cancels: [{ a: 0, o: 635841486210 }] }],
    ]);
  });

  it('is answered with its id, or with why not', async () => {
    const [unsigned] = quiet.orderActions([order], recordedAt);
    if (!unsigned) throw new Error('no action');
    const signed: SignedVenueAction = {
      unsigned,
      action: unsigned.action,
      nonce: recordedAt.getTime(),
      signature: `0x${'1'.repeat(130)}`,
      signer: SPIKE_AGENT,
      expiresAfter: null,
    };
    const answering = (data: unknown) =>
      venue(() =>
        Promise.resolve(
          new Response(JSON.stringify({ status: 'ok', response: { type: 'trailingStop', data } }), { status: 200 }),
        ),
      ).submit(SPIKE_ACCOUNT, signed);
    expect(await answering({ oid: 635841486210 })).toEqual([{ status: 'open', venueOrderId: '635841486210' }]);
    expect(await answering({ error: 'Too close' })).toEqual([{ status: 'rejected', reason: 'Too close' }]);
    expect(await answering({ status: { error: 'No position' } })).toEqual([
      { status: 'rejected', reason: 'No position' },
    ]);
  });

  it('is read with where it is, once it follows the price', async () => {
    const waiting = { ...row, oid: 2, triggerCondition: 'Activation 46000, retracement 1%' };
    const [follows, waits] = await reading({ frontendOpenOrders: [row, waiting] }).openOrders(SPIKE_ACCOUNT);
    expect(follows).toMatchObject({
      venueOrderId: '635841486210',
      orderId: undefined,
      reduceOnly: true,
      placedAt: new Date(PLACED),
      trail: { level: '44483.7', best: '44933' },
    });
    expect(waits?.trail).toEqual({ level: null, best: null });
  });

  it('is looked up by its id; without one, by what it is and when it was sent', async () => {
    const orderStatus = {
      status: 'order',
      order: { order: row, status: 'reduceOnlyCanceled', statusTimestamp: ENDED },
    };
    const ended = { venueOrderId: '635841486210', status: 'cancelled', reason: 'reduceOnlyCanceled' };
    const asked: unknown[] = [];
    expect(await reading({ orderStatus }, asked).findOrder(SPIKE_ACCOUNT, answered)).toMatchObject(ended);
    expect(asked).toEqual([{ type: 'orderStatus', user: SPIKE_ACCOUNT.toLowerCase(), oid: 635841486210 }]);

    const history = [past('reduceOnlyCanceled'), past('open', PLACED)];
    const answers = { orderStatus, frontendOpenOrders: [], historicalOrders: history };
    expect(await reading(answers).findOrder(SPIKE_ACCOUNT, lost)).toMatchObject(ended);
    // Placed before ours left, of another size, or none at all: not there.
    const early = { ...lost, sendBy: new Date(PLACED + 60_000) };
    const larger = { ...lost, intent: { ...lost.intent, size: decimal('0.0003') } };
    for (const other of [early, larger]) expect(await reading(answers).findOrder(SPIKE_ACCOUNT, other)).toBeNull();
  });

  it('tells the market order that took its place when it fired, if it has an id of its own', async () => {
    const orderStatus = { status: 'order', order: { order: row, status: 'triggered', statusTimestamp: ENDED } };
    const own = [past('triggered'), past('open', PLACED)];
    const child = past('filled', ENDED + 100, { oid: 7, orderType: 'Market', timestamp: ENDED + 100 });
    const stranger = past('filled', ENDED + 100, {
      oid: 8,
      orderType: 'Market',
      timestamp: ENDED,
      cloid: clientIdOf(ENTRY),
    });
    const find = (historicalOrders: object[]) =>
      reading({ orderStatus, historicalOrders }).findOrder(SPIKE_ACCOUNT, answered);
    expect(await find([stranger, child, ...own])).toMatchObject({ venueOrderId: '635841486210', successorId: '7' });
    expect((await find([stranger, ...own]))?.successorId).toBeUndefined();
  });
});

describe('HyperliquidVenue on the mainnet (the spike run)', () => {
  const spike = venue(spikeReads);

  it('keeps the client id on a take profit attached to its entry, and reads its cancel by it', async () => {
    // Cancelled by the venue when the position closed: reduce-only orders left without a position go.
    expect(await spike.findOrder(SPIKE_ACCOUNT, toFind(execution.known))).toMatchObject({
      status: 'cancelled',
      reason: 'reduceOnlyCanceled',
    });
  });

  it('gives the fills of our orders their order id, and none to an order sent without one', async () => {
    const fills = await spike.fills(SPIKE_ACCOUNT, new Date(execution.since));
    const action = (execution.submitted.request.body as PostedAction).action as { orders: { c: string }[] };
    expect(fills.map((f) => f.orderId)).toEqual([orderIdOf(action.orders[0]?.c ?? ''), undefined]);
    expect(fills.every((f) => f.kind === 'trade')).toBe(true);
  });

  it('refuses an expired action as a whole', async () => {
    await expect(
      venue(replayFetch([execution.refused])).submit(SPIKE_ACCOUNT, signedOf(execution.refused)),
    ).rejects.toThrow(/already expired/);
  });
});
