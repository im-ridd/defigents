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

  it('refuses what it cannot hold: trailing, children out of place, another market', () => {
    const trailing = request(
      STOP,
      'sell',
      { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null },
      true,
    );
    expect(() => quiet.orderActions([trailing], recordedAt)).toThrow(VenueRefusedError);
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
  unsupported: request(
    STOP,
    'sell',
    { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null },
    true,
  ),
  submitted: {
    signed: signedOf(execution.submitted),
    fetch: replayFetch([execution.submitted]),
    statuses: ['filled', 'waiting', 'waiting'],
  },
  refused: { signed: signedOf(execution.refused), fetch: replayFetch([execution.refused]) },
  account: { address: SPIKE_ACCOUNT, since: new Date(execution.since), fetch: spikeReads },
  lookup: { fetch: spikeReads, known: toFind(execution.known), unknown: toFind(execution.unknown) },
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
