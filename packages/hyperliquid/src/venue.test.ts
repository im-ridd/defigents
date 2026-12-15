import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  clientIdOf,
  decimal,
  HYPERLIQUID,
  perpAssetId,
  VenueRefusedError,
  type Instrument,
  type OrderType,
  type SignedVenueAction,
  type VenueOrderRequest,
} from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  describeMarketStreamContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { HyperliquidApi } from './api.ts';
import { HyperliquidExchange } from './exchange.ts';
import { HyperliquidMarketStream } from './stream.ts';
import { HLP_STRATEGY } from './test-addresses.ts';
import { HyperliquidVenue } from './venue.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE, WeightBudget } from './weight.ts';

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
    const action = quiet.orderAction([entry, takeProfit, stop], recordedAt);
    expect(action).toMatchObject({ venue: HYPERLIQUID, network: 'mainnet', purpose: 'venue-order', key: 'trading' });
    expect(action.expiresAt?.getTime()).toBe(recordedAt.getTime() + 20_000);
    expect(action.action).toEqual({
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
    expect(quiet.orderAction([limit], recordedAt).action).toMatchObject({
      grouping: 'na',
      orders: [{ p: '90000', t: { limit: { tif: 'Alo' } } }],
    });
  });

  it('refuses what it cannot hold: trailing, children out of place, another market', () => {
    const trailing = request(STOP, 'sell', { kind: 'trailing', distanceBps: 100, activationPrice: null }, true);
    expect(() => quiet.orderAction([trailing], recordedAt)).toThrow(VenueRefusedError);
    expect(() => quiet.orderAction([takeProfit, entry], recordedAt)).toThrow(/after their entry/);
    const opening = request(TAKE_PROFIT, 'sell', trigger('take-profit', '108000', '107000'), false, ENTRY);
    expect(() => quiet.orderAction([entry, opening], recordedAt)).toThrow(/reduce-only triggers/);
    const eth = { ...entry, instrument: { ...instrument, market: perpAssetId(HYPERLIQUID, 'ETH') } };
    expect(() => quiet.orderAction([eth], recordedAt)).toThrow(/do not match/);
  });

  it('cancels by our client id', () => {
    const action = quiet.cancelAction([{ instrument, orderId: ENTRY }], recordedAt);
    expect(action).toMatchObject({ purpose: 'venue-cancel', key: 'trading' });
    expect(action.action).toEqual({ type: 'cancelByCloid', cancels: [{ asset: 0, cloid: clientIdOf(ENTRY) }] });
  });
});

describe('HyperliquidVenue answers', () => {
  const unsigned = venue(() => Promise.reject(new Error('no call'))).orderAction([entry, takeProfit, stop], recordedAt);
  const signature = `0x${'1'.repeat(64)}${'2'.repeat(64)}1c`;
  const signed: SignedVenueAction = { unsigned, action: unsigned.action, nonce: 1, signature, signer: '0xabc' };
  const posted = {
    action: unsigned.action,
    nonce: 1,
    signature: { r: `0x${'1'.repeat(64)}`, s: `0x${'2'.repeat(64)}`, v: 28 },
    expiresAfter: unsigned.expiresAt?.getTime(),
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
    ).submit(signed);
    expect(outcomes).toEqual([
      { status: 'filled', venueOrderId: '77' },
      { status: 'waiting' },
      { status: 'rejected', reason: 'Order has invalid price.' },
    ]);
  });

  it('tells a refused action from an unreadable answer', async () => {
    await expect(
      venue(answer({ status: 'err', response: 'User or API Wallet 0x1 does not exist.' })).submit(signed),
    ).rejects.toBeInstanceOf(VenueRefusedError);
    await expect(
      venue(answer({ status: 'ok', response: { type: 'order', data: { statuses: [{ odd: 1 }] } } })).submit(signed),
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
    expect(await venue(lookup({ status: 'unknownOid' })).orderById('0xABC', ENTRY)).toBeNull();
    expect(await venue(lookup(order('filled'))).orderById('0xabc', ENTRY)).toEqual({
      venueOrderId: '9',
      status: 'filled',
      reason: null,
    });
    expect(await venue(lookup(order('triggered'))).orderById('0xabc', ENTRY)).toMatchObject({ status: 'open' });
    expect(await venue(lookup(order('canceled'))).orderById('0xabc', ENTRY)).toMatchObject({
      status: 'cancelled',
      reason: null,
    });
    expect(await venue(lookup(order('marginCanceled'))).orderById('0xabc', ENTRY)).toMatchObject({
      status: 'cancelled',
      reason: 'marginCanceled',
    });
    expect(await venue(lookup(order('minTradeNtlRejected'))).orderById('0xabc', ENTRY)).toMatchObject({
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
