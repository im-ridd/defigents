import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decimal,
  PACIFICA,
  perpAssetId,
  VenueRefusedError,
  type Instrument,
  type OrderIntent,
  type OrderToFind,
  type OrderType,
  type SignedVenueAction,
  type VenueOrderRequest,
} from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  ProviderError,
  ProviderGate,
  WeightBudget,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  constantFetch,
  describeMarketStreamContract,
  describeVenueAdapterContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import {
  PACIFICA_READ_STATUSES,
  PACIFICA_REFUSAL_STATUSES,
  PacificaApi,
  PacificaExchange,
  PacificaMarketStream,
  PacificaOrdersApi,
  PacificaVenue,
} from './index.ts';
import { NO_ACCOUNT, TRADING_ACCOUNT, TRAILING_ACCOUNT } from './test-addresses.ts';

type RecordedLookup = Omit<OrderToFind, 'sendBy'> & { readonly sendBy: string };
const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/pacifica-engine.json'), 'utf8'),
) as {
  recordedAt: string;
  since: string;
  fundingSince: string;
  lookups: Record<'known' | 'triggered' | 'unknown', RecordedLookup>;
  exchanges: RecordedExchange[];
  stream: string[];
};
const recordedAt = new Date(fixture.recordedAt);
const recordedFetch = replayFetch(fixture.exchanges);
const lookupOf = (name: keyof typeof fixture.lookups): OrderToFind => {
  const { sendBy, ...order } = fixture.lookups[name];
  return { ...order, sendBy: new Date(sendBy) };
};

const API = 'https://api.pacifica.fi/api/v1';
const HOUR_MS = 3_600_000;

function venue(fetch: FetchFn, clock: Clock = new ManualClock(recordedAt.getTime()), budget?: WeightBudget) {
  const http = (answeredStatuses: readonly number[]): HttpClient =>
    new HttpClient(new ProviderGate('pacifica', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
      fetch,
      answeredStatuses,
    });
  const reads = { http: http(PACIFICA_READ_STATUSES), network: 'mainnet', budget } as const;
  return new PacificaVenue({
    id: 'pacifica-venue',
    network: 'mainnet',
    api: new PacificaApi({ ...reads, clock }),
    orders: new PacificaOrdersApi(reads),
    exchange: new PacificaExchange({ http: http(PACIFICA_REFUSAL_STATUSES), network: 'mainnet' }),
    clock,
  });
}

const BTC = perpAssetId(PACIFICA, 'BTC');
const ENTRY = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b';
const TAKE_PROFIT = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5c';
const STOP = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5d';
const LATER_PROFIT = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5e';
/** Solana's clock sysvar, standing in for a trading key. */
const KEY = 'SysvarC1ock11111111111111111111111111111111';

const instrument: Instrument = {
  venue: PACIFICA,
  market: BTC,
  symbol: 'BTC',
  venueRef: 'BTC',
  kind: 'perp',
  lot: decimal('0.00001'),
  price: { kind: 'tick', tick: decimal('1') },
  minNotional: decimal('10'),
  maxLeverage: 50,
};

function request(
  orderId: string,
  side: 'buy' | 'sell',
  type: OrderType,
  rest: { reduceOnly?: boolean; parentId?: string; size?: string } = {},
): VenueOrderRequest {
  const { reduceOnly = false, parentId, size = '0.0002' } = rest;
  const intent: OrderIntent = {
    venue: PACIFICA,
    market: BTC,
    side,
    size: decimal(size),
    type,
    reduceOnly,
    bot: null,
  };
  return { orderId, instrument, parentId, intent };
}
const trigger = (kind: 'take-profit' | 'stop', at: string, worst: string): OrderType => ({
  kind: 'trigger',
  trigger: kind,
  triggerPrice: decimal(at),
  worstPrice: decimal(worst),
});
const market: OrderType = { kind: 'market', worstPrice: decimal('99000') };
const takeProfitAt = trigger('take-profit', '108000', '107000');
const stopAt = trigger('stop', '88000', '87000');
const trailing: OrderType = { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null };
const entry = request(ENTRY, 'buy', market);
const withEntry = { reduceOnly: true, parentId: ENTRY };
const takeProfit = request(TAKE_PROFIT, 'sell', takeProfitAt, withEntry);
const stop = request(STOP, 'sell', stopAt, withEntry);

const breakeven = request(STOP, 'sell', { kind: 'breakeven', afterGainBps: 100, offsetBps: 10 }, { reduceOnly: true });

const quiet = venue(() => Promise.reject(new Error('no call expected')));

describe('PacificaVenue actions (built, never signed)', () => {
  it('writes an entry with its take profit and stop as one order, at the worst price and at once', () => {
    const [action, ...others] = quiet.orderActions([entry, takeProfit, stop], recordedAt);
    expect(others).toEqual([]);
    expect(action).toMatchObject({ venue: PACIFICA, purpose: 'venue-order', key: 'trading' });
    expect(action?.orderIds).toEqual([ENTRY, TAKE_PROFIT, STOP]);
    expect(action?.expiresAt?.getTime()).toBe(recordedAt.getTime() + 20_000);
    expect(action?.action).toEqual({
      type: 'create_order',
      data: {
        symbol: 'BTC',
        side: 'bid',
        price: '99000',
        amount: '0.0002',
        tif: 'IOC',
        reduce_only: false,
        client_order_id: ENTRY,
        take_profit: { stop_price: '108000', client_order_id: TAKE_PROFIT, trigger_price_type: 'mark_price' },
        stop_loss: { stop_price: '88000', client_order_id: STOP, trigger_price_type: 'mark_price' },
      },
    });
    const limit = request(ENTRY, 'sell', { kind: 'limit', price: decimal('90000'), timeInForce: 'post-only' });
    expect(quiet.orderActions([limit], recordedAt)[0]?.action).toMatchObject({
      data: { side: 'ask', price: '90000', tif: 'ALO' },
    });
  });

  it('sends exits on their own one by one, each the way the venue takes it', () => {
    const alone = { reduceOnly: true, size: '0.0001' };
    const steps = [request(STOP, 'sell', stopAt, alone), request(TAKE_PROFIT, 'sell', takeProfitAt, alone)];
    const actions = quiet.orderActions(steps, recordedAt);
    expect(actions.map((a) => a.orderIds)).toEqual([[STOP], [TAKE_PROFIT]]);
    expect(actions.map((a) => a.action)).toEqual([
      {
        type: 'create_stop_order',
        data: {
          symbol: 'BTC',
          side: 'ask',
          reduce_only: true,
          stop_order: {
            stop_price: '88000',
            client_order_id: STOP,
            trigger_price_type: 'mark_price',
            amount: '0.0001',
          },
        },
      },
      // Set on the position it would lose our id: it waits in the book instead, and can only close.
      {
        type: 'create_order',
        data: {
          symbol: 'BTC',
          side: 'ask',
          price: '108000',
          amount: '0.0001',
          tif: 'GTC',
          reduce_only: true,
          client_order_id: TAKE_PROFIT,
        },
      },
    ]);
  });

  it.each<[string, VenueOrderRequest[], RegExp]>([
    ['nothing', [], /no order/],
    ['a break-even', [breakeven], /not held/],
    ['a trailing stop that could open', [request(STOP, 'sell', trailing)], /only closes/],
    ['an exit before its entry', [takeProfit, entry], /after their entry/],
    ['an exit on the side of its entry', [entry, request(STOP, 'buy', stopAt, withEntry)], /after their entry/],
    ['two stops with an entry', [entry, stop, request(TAKE_PROFIT, 'sell', stopAt, withEntry)], /one stop/],
    ['a stop for half the entry', [entry, request(STOP, 'sell', stopAt, { ...withEntry, size: '0.0001' })], /all of/],
    ['a stop that could open', [request(STOP, 'sell', stopAt)], /only closes/],
    ['a take profit that could open', [request(STOP, 'sell', takeProfitAt)], /only closes/],
    ['another market', [{ ...entry, instrument: { ...instrument, market: 'x' as never } }], /do not match/],
    ['another venue', [{ ...entry, instrument: { ...instrument, venue: 'x' as never } }], /not a Pacifica/],
  ])('refuses %s', (_label, orders, reason) => {
    expect(() => quiet.orderActions(orders, recordedAt)).toThrow(VenueRefusedError);
    expect(() => quiet.orderActions(orders, recordedAt)).toThrow(reason);
  });

  it('cancels one order at a time by our id, waiting exits in their own way', () => {
    const actions = quiet.cancelActions(
      [
        { instrument, orderId: ENTRY, type: market, withEntry: false },
        { instrument, orderId: STOP, type: stopAt, withEntry: false },
        // Sent with its entry it is a waiting exit, on its own an order of the book.
        { instrument, orderId: TAKE_PROFIT, type: takeProfitAt, withEntry: true },
        { instrument, orderId: LATER_PROFIT, type: takeProfitAt, withEntry: false },
      ],
      recordedAt,
    );
    const attached = { type: 'cancel_stop_order', data: { symbol: 'BTC', client_order_id: TAKE_PROFIT } };
    const inTheBook = { type: 'cancel_order', data: { symbol: 'BTC', client_order_id: LATER_PROFIT } };
    expect(actions.map((a) => [a.purpose, a.orderIds, a.action])).toEqual([
      ['venue-cancel', [ENTRY], { type: 'cancel_order', data: { symbol: 'BTC', client_order_id: ENTRY } }],
      ['venue-cancel', [STOP], { type: 'cancel_stop_order', data: { symbol: 'BTC', client_order_id: STOP } }],
      ['venue-cancel', [TAKE_PROFIT], attached],
      ['venue-cancel', [LATER_PROFIT], inTheBook],
    ]);
  });

  it('sets the margin mode and the leverage only where the account has others', async () => {
    const chosen = (settings: readonly object[]) =>
      venue(constantFetch(200, { success: true, data: { margin_settings: settings } }));
    const typesFor = async (settings: readonly object[], leverage: number, cross: boolean) => {
      const actions = await chosen(settings).leverageActions(KEY, { instrument, leverage, cross }, recordedAt);
      return actions.map((a) => a.action);
    };
    // Never touched: cross, at the highest leverage of the market.
    expect(await typesFor([], 5, false)).toEqual([
      { type: 'update_margin_mode', data: { symbol: 'BTC', is_isolated: true } },
      { type: 'update_leverage', data: { symbol: 'BTC', leverage: 5 } },
    ]);
    expect(await typesFor([], 50, true)).toEqual([]);
    const isolated = [{ symbol: 'BTC', isolated: true, leverage: 5 }];
    expect(await typesFor(isolated, 5, false)).toEqual([]);
    expect((await typesFor(isolated, 7, false)).map((a) => a.type)).toEqual(['update_leverage']);
    await expect(typesFor(isolated, 51, false)).rejects.toBeInstanceOf(VenueRefusedError);
  });
});

/** An action signed by the trading key, as the signer answers. */
function signedAs(unsigned: SignedVenueAction['unsigned'] | undefined): SignedVenueAction {
  if (!unsigned) throw new Error('no action');
  const nonce = recordedAt.getTime();
  return {
    unsigned,
    action: unsigned.action,
    nonce,
    signature: '1'.repeat(64),
    signer: KEY,
    expiresAfter: nonce + 20_000,
  };
}
const signedEntry = signedAs(quiet.orderActions([entry, takeProfit, stop], recordedAt)[0]);

/** The venue's answer to that very request: its body is checked by the replay. */
function answering(signed: SignedVenueAction, path: string, status: number, body: unknown): FetchFn {
  const posted = {
    ...(signed.action.data as object),
    account: TRADING_ACCOUNT,
    agent_wallet: KEY,
    signature: signed.signature,
    timestamp: signed.nonce,
    expiry_window: 20_000,
  };
  return replayFetch([{ request: { method: 'POST', url: `${API}${path}`, body: posted }, response: { status, body } }]);
}

// Nobody signed for the public account: the answers are the ones the documentation gives, wrapped as
// every recorded answer is. Those of a real order come with the first test on the mainnet.
const accepted = { success: true, data: { order_id: 12345 }, error: null, code: null };
const refusal = { success: false, data: null, error: 'Invalid signature', code: 400 };

describeVenueAdapterContract('PacificaVenue', {
  create: (fetch, clock) => venue(fetch, clock),
  recordedAt,
  instruments: recordedFetch,
  marks: recordedFetch,
  orders: [entry, takeProfit, stop],
  unsupported: breakeven,
  settings: recordedFetch,
  submitted: {
    signed: signedEntry,
    fetch: answering(signedEntry, '/orders/create', 200, accepted),
    statuses: ['open', 'waiting', 'waiting'],
  },
  refused: { signed: signedEntry, fetch: answering(signedEntry, '/orders/create', 400, refusal) },
  account: { address: TRADING_ACCOUNT, since: new Date(fixture.since), fetch: recordedFetch },
  lookup: { fetch: recordedFetch, known: lookupOf('known'), unknown: lookupOf('unknown') },
});

describeMarketStreamContract('PacificaMarketStream', {
  create: (connect, clock) => new PacificaMarketStream({ id: 'pacifica-stream', network: 'mainnet', connect, clock }),
  recordedAt: new Date(recordedAt.getTime() + HOUR_MS),
  markets: [BTC, perpAssetId(PACIFICA, 'SOL')],
  messages: fixture.stream,
});

describe('PacificaVenue reads (recorded on a public account)', () => {
  const recorded = venue(recordedFetch);

  it('opens positions only on coins that trade enough, and still knows the other markets', async () => {
    const instruments = await recorded.instruments();
    const bySymbol = new Map(instruments.map((i) => [i.symbol, i]));
    expect(bySymbol.get('BTC')).toMatchObject({
      venueRef: 'BTC',
      kind: 'perp',
      minNotional: '10',
      maxLeverage: 50,
      price: { kind: 'tick', tick: '1' },
    });
    expect(bySymbol.get('BTC')?.closeOnly).toBeUndefined();
    expect(bySymbol.get('SOL')?.closeOnly).toBeUndefined();
    expect(bySymbol.get('DOGE')?.closeOnly).toMatch(/trades too little/);
    expect(bySymbol.get('NVDA')?.closeOnly).toMatch(/Only coins/);
    expect(bySymbol.get('XAU')?.closeOnly).toMatch(/Only coins/);
    expect(bySymbol.has('SOL-USDC')).toBe(false);
  });

  it('gives waiting exits the price they trigger at, with our id where they have one', async () => {
    const open = await recorded.openOrders(TRADING_ACCOUNT);
    expect(open.length).toBeGreaterThan(0);
    for (const order of open) {
      expect(order.price).not.toBe('0');
      expect(order.orderId).toMatch(/^[0-9a-f-]{36}$/);
      expect(order.placedAt?.getTime()).toBeLessThan(recordedAt.getTime());
    }
  });

  it('reads trades with the profit before fees, and funding with the sign of the position', async () => {
    const fills = await venue(recordedFetch).fills(TRADING_ACCOUNT, new Date(fixture.since));
    const raw = fixture.exchanges.find((e) => e.request.url.includes('/trades/history'))?.response.body as {
      data: { history_id: number; side: string; pnl: string; fee: string }[];
    };
    expect(fills).toHaveLength(raw.data.length);
    for (const row of raw.data) {
      const fill = fills.find((f) => f.id === String(row.history_id));
      expect(fill?.side).toBe(row.side === 'open_long' || row.side === 'close_short' ? 'buy' : 'sell');
      expect(Number(fill?.closedPnl)).toBeCloseTo(Number(row.pnl) + Number(row.fee), 6);
      if (row.side.startsWith('open')) expect(Number(fill?.closedPnl)).toBe(0);
    }
    const funding = await recorded.funding(TRADING_ACCOUNT, new Date(fixture.fundingSince));
    expect(funding.length).toBeGreaterThan(0);
    const account = await recorded.account(TRADING_ACCOUNT);
    for (const position of account.positions) {
      const paid = funding.find((p) => p.market === position.market);
      if (paid) expect(paid.size.startsWith('-')).toBe(position.size.startsWith('-'));
    }
  });

  it('has nothing at an address that never deposited', async () => {
    const nobody = venue(constantFetch(404, { success: false, data: null, error: 'Account not found', code: 404 }));
    expect(await nobody.account(NO_ACCOUNT)).toEqual({ equity: '0', withdrawable: '0', positions: [] });
  });
});

const ok = (data: unknown): object => ({ success: true, data, has_more: false });
const T0 = Date.UTC(2026, 11, 25, 12);

/** A line of the order history: a stop of ours for 0.0002 BTC, resting. */
const line = (over: object): object => ({
  order_id: 10,
  client_order_id: STOP,
  symbol: 'BTC',
  side: 'ask',
  amount: '0.0002',
  filled_amount: '0',
  order_status: 'open',
  stop_price: '88000',
  reduce_only: true,
  reason: null,
  created_at: T0 - HOUR_MS,
  updated_at: T0 - HOUR_MS,
  ...over,
});
const fired = (over: object = {}): object =>
  line({ order_status: 'cancelled', reason: 'stop_triggered', updated_at: T0, ...over });
const successor = (over: object = {}): object =>
  line({
    order_id: 20,
    client_order_id: null,
    stop_price: null,
    order_status: 'filled',
    created_at: T0 + 1,
    updated_at: T0 + 1,
    ...over,
  });
const ours = (venueOrderId: string | null, id = STOP): OrderToFind => ({
  id,
  venueOrderId,
  intent: stop.intent,
  sendBy: new Date(T0 - HOUR_MS + 20_000),
});

/** A venue whose history is these lines, `at` a moment; every other reading fails. */
function withHistory(lines: readonly object[], at = T0 + 5000, asked: string[] = []): PacificaVenue {
  return venue((url) => {
    asked.push(url.replace(API, ''));
    return Promise.resolve(
      url.includes('/orders/history?')
        ? jsonResponse(200, ok(lines))
        : jsonResponse(404, { success: false, data: null, error: 'Order history not found', code: 404 }),
    );
  }, new ManualClock(at));
}

describe('PacificaVenue lookups', () => {
  it('finds a filled order by our id, as recorded, and the order a triggered stop became', async () => {
    const recorded = venue(recordedFetch);
    expect(await recorded.findOrder(TRADING_ACCOUNT, lookupOf('known'))).toMatchObject({ status: 'filled' });
    const triggered = await recorded.findOrder(TRADING_ACCOUNT, lookupOf('triggered'));
    expect(triggered).toMatchObject({ status: 'filled', reason: null });
    expect(triggered?.successorId).toMatch(/^\d+$/);
    expect(triggered?.successorId).not.toBe(triggered?.venueOrderId);
  });

  it('reads the events of an order too old for the last ones, and keeps one not listed yet', async () => {
    const [events] = fixture.exchanges.filter((e) => e.request.url.includes('history_by_id'));
    const id = events?.request.url.split('=').at(-1) ?? '';
    const old = venue((url, init) =>
      url.includes('/orders/history?') ? Promise.resolve(jsonResponse(200, ok([]))) : recordedFetch(url, init),
    );
    // Its successor is in none of the pages any more: it triggered long ago.
    expect(await old.findOrder(TRADING_ACCOUNT, { ...lookupOf('triggered'), venueOrderId: id })).toEqual({
      venueOrderId: id,
      status: 'cancelled',
      reason: 'stop_triggered',
    });
    expect(await withHistory([]).findOrder(KEY, ours('10'))).toEqual({
      venueOrderId: '10',
      status: 'open',
      reason: null,
    });
    expect(await withHistory([]).findOrder(KEY, ours(null))).toBeNull();
  });

  it.each<[string, object, object]>([
    ['resting', line({}), { status: 'open' }],
    ['filled in part', line({ order_status: 'partially_filled' }), { status: 'open' }],
    ['cancelled by us', line({ order_status: 'cancelled', reason: 'cancel' }), { status: 'cancelled', reason: null }],
    [
      'cancelled by the venue',
      line({ order_status: 'cancelled', reason: 'post_only_rejected' }),
      { status: 'cancelled', reason: 'post_only_rejected' },
    ],
    ['refused', line({ order_status: 'rejected' }), { status: 'rejected', reason: 'rejected' }],
    ['in a state nobody told us of', line({ order_status: 'paused' }), { status: 'open' }],
    ['filled', line({ order_status: 'filled' }), { status: 'filled' }],
    [
      'filled for less than asked, cut to the position',
      line({ order_status: 'filled', amount: '0.0001' }),
      { status: 'cancelled', reason: 'the position was smaller' },
    ],
  ])('says what became of an order: %s', async (_label, row, view) => {
    expect(await withHistory([row]).findOrder(KEY, ours('10'))).toMatchObject({ venueOrderId: '10', ...view });
    expect(await withHistory([row]).findOrder(KEY, ours(null))).toMatchObject({ venueOrderId: '10', ...view });
  });

  it('follows a stop to its own market order, not to another one like it', async () => {
    const others = [
      successor({ order_id: 21, client_order_id: ENTRY }),
      successor({ order_id: 22, side: 'bid' }),
      successor({ order_id: 23, symbol: 'ETH' }),
      successor({ order_id: 24, created_at: T0 - 60_000 }),
      successor({ order_id: 25, created_at: T0 + 60_000 }),
      successor({ order_id: 26, reduce_only: false }),
    ];
    const found = await withHistory([...others, successor(), fired()]).findOrder(KEY, ours('10'));
    expect(found).toEqual({ venueOrderId: '10', successorId: '20', status: 'filled', reason: null });
    // Not written yet: the stop is neither gone nor filled; much later, it left nothing.
    expect(await withHistory([...others, fired()]).findOrder(KEY, ours('10'))).toMatchObject({ status: 'open' });
    expect(await withHistory([...others, fired()], T0 + 300_000).findOrder(KEY, ours('10'))).toMatchObject({
      status: 'cancelled',
      reason: 'stop_triggered',
    });
  });

  it('pairs stops of one size that triggered together with an order each', async () => {
    const twin = fired({ order_id: 11, client_order_id: TAKE_PROFIT });
    const history = [successor({ order_id: 21 }), successor(), twin, fired()];
    const found = await Promise.all(
      [ours('10'), ours('11', TAKE_PROFIT)].map((o) => withHistory(history).findOrder(KEY, o)),
    );
    expect(found.map((f) => f?.successorId)).toEqual(['20', '21']);
    // The position was smaller than the stop: so is its order.
    const cut = await withHistory([successor({ amount: '0.0001' }), fired()]).findOrder(KEY, ours('10'));
    expect(cut).toMatchObject({ successorId: '20', status: 'cancelled', reason: 'the position was smaller' });
  });

  it('reads the last orders once for several lookups', async () => {
    const asked: string[] = [];
    const history = withHistory([successor(), fired(), line({ order_id: 9, client_order_id: ENTRY })], T0, asked);
    await history.findOrder(KEY, ours('9', ENTRY));
    await history.findOrder(KEY, ours('10'));
    await history.findOrder(KEY, ours(null));
    expect(asked).toEqual([`/orders/history?account=${KEY}&limit=100`]);
  });

  it('goes back page by page to the moment the order was sent', async () => {
    const page = (rows: object[], next_cursor: string | null) => ({
      success: true,
      data: rows,
      next_cursor,
      has_more: next_cursor !== null,
    });
    const asked: string[] = [];
    const paged = venue((url) => {
      asked.push(new URL(url).searchParams.get('cursor') ?? 'first');
      if (!url.includes('cursor')) return Promise.resolve(jsonResponse(200, page([successor()], 'a')));
      if (url.includes('cursor=a')) return Promise.resolve(jsonResponse(200, page([line({})], 'b')));
      return Promise.resolve(jsonResponse(200, page([line({ order_id: 3, created_at: 1 })], 'c')));
    }, new ManualClock(T0));
    expect(await paged.findOrder(KEY, ours(null, ENTRY))).toBeNull();
    expect(asked).toEqual(['first', 'a', 'b']);
  });
});

describe('PacificaVenue sends', () => {
  const cancel = signedAs(
    quiet.cancelActions([{ instrument, orderId: ENTRY, type: market, withEntry: false }], recordedAt)[0],
  );
  const alone = { reduceOnly: true };
  const plainStop = signedAs(quiet.orderActions([request(STOP, 'sell', stopAt, alone)], recordedAt)[0]);
  const profit = signedAs(quiet.orderActions([request(TAKE_PROFIT, 'sell', takeProfitAt, alone)], recordedAt)[0]);

  it.each<[string, SignedVenueAction, string, unknown, object[]]>([
    ['a cancel', cancel, '/orders/cancel', { success: true }, [{ status: 'done' }]],
    ['a stop', plainStop, '/orders/stop/create', accepted, [{ status: 'open', venueOrderId: '12345' }]],
    [
      'a stop, answered as documented',
      plainStop,
      '/orders/stop/create',
      { order_id: 7 },
      [{ status: 'open', venueOrderId: '7' }],
    ],
    ['a take profit', profit, '/orders/create', accepted, [{ status: 'open', venueOrderId: '12345' }]],
    [
      'an order, taken without its id',
      signedEntry,
      '/orders/create',
      { success: true, data: null },
      [{ status: 'waiting' }, { status: 'waiting' }, { status: 'waiting' }],
    ],
  ])('posts %s where the venue takes it', async (_label, signed, path, body, outcomes) => {
    const answer = answering(signed, path, 200, body);
    expect(await venue(answer).submit(TRADING_ACCOUNT, signed)).toEqual(outcomes);
  });

  it('tells a refusal from a send nobody knows the end of', async () => {
    const sent = (status: number, body: unknown) =>
      venue(constantFetch(status, body)).submit(TRADING_ACCOUNT, signedEntry);
    await expect(sent(422, { ...refusal, error: 'Insufficient balance' })).rejects.toMatchObject({
      reason: 'insufficient-margin',
    });
    await expect(sent(400, { error: 'Invalid order parameters', code: 400 })).rejects.toMatchObject({
      reason: 'rejected',
    });
    // Too many requests: it was turned away before it was read.
    await expect(sent(429, 'Too many requests')).rejects.toMatchObject({ reason: 'rate-limited' });
    await expect(sent(500, { success: false, error: 'oops' })).rejects.toBeInstanceOf(ProviderError);
    await expect(sent(200, { hello: 1 })).rejects.toBeInstanceOf(ProviderError);
    const lost = venue(() => Promise.reject(new TypeError('socket closed')));
    await expect(lost.submit(TRADING_ACCOUNT, signedEntry)).rejects.toBeInstanceOf(ProviderError);
  });

  it('sends nothing without an expiry: an order must not arrive late', async () => {
    await expect(quiet.submit(KEY, { ...signedEntry, expiresAfter: null })).rejects.toBeInstanceOf(VenueRefusedError);
  });
});

describe('PacificaVenue and its credits', () => {
  /** An account whose balance changes when told, and how many times its trades are read. */
  function trading() {
    const state = { balance: '100', trades: 0 };
    const clock = new ManualClock(T0);
    const watched = venue((url) => {
      if (url.includes('/trades/history')) {
        state.trades += 1;
        return Promise.resolve(jsonResponse(200, ok([])));
      }
      const account = { account_equity: '100', available_to_withdraw: '90', total_margin_used: '0' };
      return Promise.resolve(jsonResponse(200, ok({ ...account, balance: state.balance, positions_count: 0 })));
    }, clock);
    const look = async (afterMs: number): Promise<number> => {
      clock.advance(afterMs);
      await watched.account(KEY);
      await watched.fills(KEY, new Date(T0 - HOUR_MS));
      return state.trades;
    };
    return { state, look };
  }

  it('reads the trades again only when the account moved, a while after it did, or after ten minutes', async () => {
    const { state, look } = trading();
    expect(await look(0)).toBe(1);
    // Read just as it was first seen: the venue may still be writing.
    expect(await look(60_000)).toBe(2);
    expect(await look(60_000)).toBe(2);
    state.balance = '99.9';
    expect(await look(60_000)).toBe(3);
    expect(await look(10_000)).toBe(4);
    expect(await look(60_000)).toBe(5);
    expect(await look(60_000)).toBe(5);
    expect(await look(10 * 60_000)).toBe(6);
  });

  it('paces its readings by what they cost, and never its orders', async () => {
    const clock = new ManualClock(recordedAt.getTime());
    const budget = new WeightBudget(20, clock);
    const paced = venue(recordedFetch, clock, budget);
    // The orders, then the trailing stops.
    await paced.openOrders(TRADING_ACCOUNT);
    await paced.funding(TRADING_ACCOUNT, new Date(fixture.fundingSince));
    expect(budget.usedInLastMinute()).toBe(12);
    const cancel = signedAs(
      paced.cancelActions([{ instrument, orderId: ENTRY, type: market, withEntry: false }], recordedAt)[0],
    );
    const sends = venue(answering(cancel, '/orders/cancel', 200, { success: true }), clock, budget);
    await sends.submit(TRADING_ACCOUNT, cancel);
    expect(budget.usedInLastMinute()).toBe(12);
    expect(clock.sleeps.filter((ms) => ms > 1000)).toEqual([]);
  });
});

describe("PacificaVenue's own trailing stop", () => {
  const STRATEGY = 'edda7b3b-22a9-492e-a6fe-66ac8d02b337';
  const POSITION = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a60';
  const order = request(STOP, 'sell', trailing, { reduceOnly: true });
  const ETH = perpAssetId(PACIFICA, 'ETH');
  const history = fixture.exchanges.find((e) => e.request.url.includes('/order_strategies/history?'));
  const [done] = (history?.response.body as { data: { strategies: Record<string, unknown>[] } }).data.strategies;
  if (!done) throw new Error('no recorded trailing stop');
  /** Ours, as the recorded one would have been. */
  const recorded: OrderToFind = {
    id: STOP,
    venueOrderId: null,
    sendBy: new Date(Number(done.created_at_ms) + 20_000),
    intent: {
      ...order.intent,
      market: ETH,
      size: decimal('37.9659'),
      type: { kind: 'trailing', distance: { unit: 'price', value: decimal('5') }, activationPrice: decimal('2417') },
    },
  };
  /** A venue with this trailing stop, by its id. */
  const withOne = (raw: object, asked: string[] = []): PacificaVenue =>
    venue((url) => {
      asked.push(url.replace(API, ''));
      return Promise.resolve(jsonResponse(200, ok(raw)));
    });

  it('is a strategy that closes, tied to the position where that is known', () => {
    const params = {
      symbol: 'BTC',
      side: 'ask',
      direction: 'exit',
      size_mode: 'defined',
      amount: '0.0002',
      trigger_price_type: 'mark',
      child_order_type: 'market',
      reduce_only: true,
      slippage_percent: '5',
    };
    const [action] = quiet.orderActions([order], recordedAt);
    expect(action?.action).toEqual({
      type: 'create_order_strategy',
      data: { strategy_type: 'trailing_stop', params: { ...params, trail_bps: 100 } },
    });
    const type: OrderType = {
      kind: 'trailing',
      distance: { unit: 'price', value: decimal('500') },
      activationPrice: decimal('90000'),
    };
    const tied = { ...request(STOP, 'sell', type, { reduceOnly: true }), positionId: POSITION };
    expect(quiet.orderActions([tied], recordedAt)[0]?.action).toEqual({
      type: 'create_order_strategy',
      data: {
        strategy_type: 'trailing_stop',
        params: {
          ...params,
          trail_value: '500',
          activation_price: '90000',
          purpose: 'position_exit',
          position_id: POSITION,
        },
      },
    });
  });

  it('is cancelled by its own id, and left for later without one or once an order took its place', () => {
    const one = { instrument, type: trailing, withEntry: false };
    const actions = quiet.cancelActions(
      [
        { ...one, orderId: STOP, venueOrderId: STRATEGY },
        { ...one, orderId: TAKE_PROFIT, venueOrderId: null },
        { ...one, orderId: LATER_PROFIT, venueOrderId: '12747344938' },
      ],
      recordedAt,
    );
    expect(actions.map((a) => [a.orderIds, a.action])).toEqual([
      [[STOP], { type: 'cancel_order_strategy', data: { strategy_id: STRATEGY } }],
    ]);
  });

  it('is answered with its id', async () => {
    const signed = signedAs(quiet.orderActions([order], recordedAt)[0]);
    const send = (data: object) =>
      venue(answering(signed, '/order_strategies/create', 200, ok(data))).submit(TRADING_ACCOUNT, signed);
    expect(await send({ strategy_id: STRATEGY })).toEqual([{ status: 'open', venueOrderId: STRATEGY }]);
    expect(await send({})).toEqual([{ status: 'unknown' }]);
  });

  it('is read among the open orders, with where it is once it follows the price', async () => {
    const waiting = { ...done, strategy_id: POSITION, state: { activated: false }, lifecycle: 'active' };
    const reads = venue((url) =>
      Promise.resolve(jsonResponse(200, ok(url.includes('/order_strategies?') ? { strategies: [done, waiting] } : []))),
    );
    const [follows, waits] = await reads.openOrders(TRAILING_ACCOUNT);
    expect(follows).toMatchObject({
      venueOrderId: STRATEGY,
      orderId: undefined,
      market: ETH,
      side: 'sell',
      size: '37.9659',
      reduceOnly: true,
      trail: { level: '2415.45', best: '2420.45' },
    });
    expect(waits?.trail).toEqual({ level: null, best: null });
  });

  it('is found by what it is, as recorded, with the order it left', async () => {
    const filled = { venueOrderId: STRATEGY, status: 'filled', reason: null, successorId: '12747344938' };
    const found = venue((url, init) =>
      url.includes('/order_strategies?')
        ? Promise.resolve(jsonResponse(200, ok({ strategies: [] })))
        : recordedFetch(url, init),
    );
    expect(await found.findOrder(TRAILING_ACCOUNT, recorded)).toEqual(filled);
    const { intent } = recorded;
    const others: OrderToFind[] = [
      { ...recorded, sendBy: new Date(Number(done.created_at_ms) + HOUR_MS) },
      { ...recorded, intent: { ...intent, side: 'buy' } },
      { ...recorded, intent: { ...intent, size: decimal('1') } },
      { ...recorded, intent: { ...intent, type: trailing } },
    ];
    for (const other of others) expect(await found.findOrder(TRAILING_ACCOUNT, other)).toBeNull();
  });

  it('is looked up by its id, and says how it ended', async () => {
    const ours = { ...recorded, venueOrderId: STRATEGY };
    const asked: string[] = [];
    expect(await withOne(done, asked).findOrder(TRAILING_ACCOUNT, ours)).toMatchObject({ status: 'filled' });
    expect(asked).toEqual([`/order_strategies/${STRATEGY}?account=${TRAILING_ACCOUNT}`]);
    const noOrder = { owned_orders: [], state: null };
    const cancelled = { ...done, ...noOrder, lifecycle: 'cancelled' };
    const view = { venueOrderId: STRATEGY, status: 'cancelled' };
    expect(await withOne(cancelled).findOrder(KEY, ours)).toEqual({ ...view, reason: null });
    expect(await withOne({ ...cancelled, lifecycle: 'failed' }).findOrder(KEY, ours)).toEqual({
      ...view,
      reason: 'failed',
    });
    expect(await withOne({ ...cancelled, lifecycle: 'active' }).findOrder(KEY, ours)).toMatchObject({ status: 'open' });
    const larger = { ...ours, intent: { ...ours.intent, size: decimal('40') } };
    expect(await withOne(done).findOrder(KEY, larger)).toMatchObject({ ...view, reason: 'filled in part' });
    // Not listed yet: the venue gave its id, so it is there.
    const missing = venue(() => Promise.resolve(jsonResponse(404, { success: false, data: null, code: 404 })));
    expect(await missing.findOrder(KEY, ours)).toEqual({ venueOrderId: STRATEGY, status: 'open', reason: null });
  });
});
