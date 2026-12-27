import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ARCH,
  decimal,
  PACIFICA,
  perpAssetId,
  VenueRefusedError,
  type Instrument,
  type OrderIntent,
  type OrderToFind,
  type OrderType,
  type SignedVenueAction,
  type UnsignedVenueAction,
  type VenueOrderRequest,
} from '@defigents/core';
import { ProviderError, type FetchFn } from '@defigents/providers';
import {
  describeMarketStreamContract,
  describeVenueAdapterContract,
  describeVenueCandlesContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { ArchMarketStream } from './index.ts';
import { bookOf, instrumentsOf, Markets } from './markets.ts';
import { ARCH_API_URL } from './network.ts';
import { ISOLATED_TRADER, NO_ACCOUNT, TRADER } from './test-addresses.ts';
import { archOf } from './testing.ts';

const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/arch-orders.json'), 'utf8'),
) as { recordedAt: string; stream: string[]; exchanges: RecordedExchange[] };
const recordedAt = new Date(fixture.recordedAt);
const recorded = replayFetch(fixture.exchanges);
const bodyOf = (path: string): unknown =>
  fixture.exchanges.find((e) => e.request.url === `${ARCH_API_URL}${path}`)?.response.body;
/** What the exchange said to an order with a false signature. */
const falseSignature = fixture.exchanges.find((e) => e.request.method === 'POST')?.response.body;
const quiet: FetchFn = () => Promise.reject(new Error('no call expected'));
const venueOf = (fetch: FetchFn) => archOf(fetch, new ManualClock(recordedAt.getTime())).venue;

const markets = Markets.parse(bodyOf('/markets'));
const listed = new Map(instrumentsOf(markets).map((i) => [i.symbol, i]));
function instrumentOf(symbol: string): Instrument {
  const found = listed.get(symbol);
  if (!found) throw new Error(`${symbol} is not recorded`);
  return found;
}
const market = (symbol: string) => perpAssetId(ARCH, symbol);

const ENTRY = '11111111-1111-4111-8111-111111111111';
const TAKE_PROFIT = '22222222-2222-4222-8222-222222222222';
const STOP = '33333333-3333-4333-8333-333333333333';

const atMarket = (worst: string): OrderType => ({ kind: 'market', worstPrice: decimal(worst) });
const limitAt = (price: string): OrderType => ({ kind: 'limit', price: decimal(price), timeInForce: 'gtc' });
const triggerAt = (trigger: 'take-profit' | 'stop', at: string, worst: string): OrderType => ({
  kind: 'trigger',
  trigger,
  triggerPrice: decimal(at),
  worstPrice: decimal(worst),
});

function request(
  orderId: string,
  side: OrderIntent['side'],
  type: OrderType,
  over: Partial<Pick<VenueOrderRequest, 'parentId' | 'leverage' | 'renewable'>> & {
    readonly symbol?: string;
    readonly size?: string;
    readonly reduceOnly?: boolean;
  } = {},
): VenueOrderRequest {
  const { symbol = 'BTC', size = '0.0004', reduceOnly = false, ...rest } = over;
  const intent = { venue: ARCH, market: market(symbol), side, size: decimal(size), type, reduceOnly, bot: null };
  return { orderId, instrument: instrumentOf(symbol), intent, leverage: 5, ...rest };
}

const withEntry = { reduceOnly: true, parentId: ENTRY };
const entry = request(ENTRY, 'buy', limitAt('48000'));
const takeProfit = request(TAKE_PROFIT, 'sell', triggerAt('take-profit', '52000', '49400'), withEntry);
const stop = request(STOP, 'sell', triggerAt('stop', '46000', '43700'), withEntry);

const NONCE = 1_798_406_000_000_001;
const BODY = { account: TRADER };
/** As the signer gives it back; what the body says is its own work, tested there. */
function signedAs(unsigned: UnsignedVenueAction | undefined, body: Record<string, unknown> = BODY): SignedVenueAction {
  if (!unsigned) throw new Error('no action');
  return {
    unsigned,
    action: { type: unsigned.action.type, body },
    nonce: NONCE,
    signature: 'ab'.repeat(64),
    signer: 'c3'.repeat(32),
    expiresAfter: null,
  };
}
const build = (...orders: VenueOrderRequest[]) => venueOf(quiet).orderActions(orders, recordedAt);
const signedEntry = signedAs(build(entry, takeProfit, stop)[0], { order: {}, take_profit: 1, stop_loss: 1 });

/** Answers one path, and tells what was sent there. */
function posting(path: string, status: number, answer: unknown) {
  const sent: unknown[] = [];
  const fetch: FetchFn = (url, init) => {
    if (url !== `${ARCH_API_URL}${path}`) return Promise.reject(new Error(`no answer for ${url}`));
    sent.push(JSON.parse(init.body as string));
    return Promise.resolve(jsonResponse(status, answer));
  };
  return { fetch, sent };
}
const answer = (over: Record<string, unknown>) => ({ status: 'resting', order_id: 7, fills: [], account: {}, ...over });
const refusal = (error: string) => ({ error, message: `because of ${error}` });

const toFind = (over: Partial<OrderToFind>): OrderToFind => ({
  id: STOP,
  intent: stop.intent,
  venueOrderId: null,
  sentAs: null,
  sendBy: null,
  ...over,
});

describeVenueAdapterContract('ArchVenue', {
  create: (fetch, clock) => archOf(fetch, clock).venue,
  recordedAt,
  instruments: recorded,
  marks: recorded,
  orders: [entry, takeProfit, stop],
  venueOrderIds: ['41', '42', '43'],
  unsupported: request(ENTRY, 'buy', { kind: 'limit', price: decimal('48000'), timeInForce: 'post-only' }),
  settings: null,
  submitted: {
    signed: signedEntry,
    fetch: posting('/orders/with-exits', 200, answer({})).fetch,
    statuses: ['open', 'waiting', 'waiting'],
  },
  refused: {
    signed: signedAs(build(request(ENTRY, 'buy', atMarket('49900')))[0]),
    fetch: posting('/orders', 422, falseSignature).fetch,
  },
  account: { address: TRADER, since: new Date(recordedAt.getTime() - 7 * 86_400_000), fetch: recorded },
  lookup: {
    fetch: recorded,
    known: toFind({ sentAs: 'n1798291803187797:sl' }),
    unknown: toFind({ sentAs: 'n1798291803187796' }),
  },
});

describeVenueCandlesContract('ArchCandles', {
  create: (fetch, clock) => archOf(fetch, clock).candles,
  fixtures: fixture.exchanges,
  recordedAt,
  request: { market: market('BTC'), interval: '1h', from: new Date(recordedAt.getTime() - 86_400_000), to: recordedAt },
  foreign: { market: perpAssetId(PACIFICA, 'BTC'), interval: '1h', from: recordedAt, to: recordedAt },
});

describeMarketStreamContract('ArchMarketStream', {
  create: (connect, clock) =>
    new ArchMarketStream({ id: 'arch-stream', markets: () => bookOf(markets), connect, clock }),
  recordedAt,
  markets: [market('BTC'), market('SOL')],
  messages: fixture.stream,
});

describe('the markets of Arch', () => {
  it('trades the coins chosen by hand, in lots and prices of a coin', () => {
    expect(listed.has('XAU')).toBe(false);
    expect(instrumentOf('BTC')).toMatchObject({
      venueRef: '0:1000000',
      lot: '0.000001',
      price: { kind: 'tick', tick: '1' },
      maxLeverage: 40,
    });
    expect(instrumentOf('DOGE')).toMatchObject({ venueRef: '12:1', lot: '1', price: { tick: '0.000001' } });
  });
});

describe('orders for the signer', () => {
  const only = (...orders: VenueOrderRequest[]) => build(...orders).map((a) => a.action);

  it('writes an order at market, which lives less than a minute and brings its margin', () => {
    const [action] = only(request(ENTRY, 'buy', atMarket('49900')));
    expect(action).toEqual({
      type: 'arch-order',
      market: 0,
      lots_per_unit: 1_000_000,
      side: 'buy',
      lots: 400,
      kind: { type: 'market' },
      limit_price: 49_900,
      // 19.96 USD at 5x, and 0.2% more for the fee.
      isolated_margin: 3_999_984,
      expires_at_ms: recordedAt.getTime() + 50_000,
      reduce_only: false,
    });
    const [sale] = only(request(ENTRY, 'sell', atMarket('49000')));
    // Its worst price is under the real one: the margin is for the real one.
    expect(sale?.isolated_margin).toBe(Math.ceil((19_600_000 * 1.015) / 5));
  });

  it('writes a limit order with its take profit and stop as one', () => {
    const [action, ...others] = build(entry, stop, takeProfit);
    expect(others).toEqual([]);
    // The take profit first, whatever the order they were asked in: their ids follow.
    expect(action?.orderIds).toEqual([ENTRY, TAKE_PROFIT, STOP]);
    expect(action?.action).toMatchObject({
      type: 'arch-order-with-exits',
      kind: { type: 'limit' },
      limit_price: 48_000,
      take_profit: 52_000,
      stop_loss: 46_000,
      expires_at_ms: recordedAt.getTime() + 119 * 86_400_000,
    });
    expect(action?.expiresAt).toBeNull();
    expect(action?.arrivesBy?.getTime()).toBeGreaterThan(recordedAt.getTime());
    expect(only(entry, stop)[0]).toMatchObject({ take_profit: 0, stop_loss: 46_000 });
  });

  it('writes what closes without margin, on its side of the price', () => {
    const alone = { reduceOnly: true, symbol: 'DOGE', size: '400' };
    const exits = [
      request(STOP, 'sell', triggerAt('stop', '0.04', '0.038'), { ...alone, renewable: true }),
      request(TAKE_PROFIT, 'sell', triggerAt('take-profit', '0.06', '0.057'), alone),
      request(STOP, 'buy', triggerAt('stop', '0.06', '0.063'), alone),
    ];
    expect(only(...exits)).toEqual([
      expect.objectContaining({
        lots: 400,
        kind: { type: 'trigger', trigger_price: 40_000, above: false },
        limit_price: 38_000,
        isolated_margin: 0,
        reduce_only: true,
        expires_at_ms: recordedAt.getTime() + 7 * 86_400_000,
      }),
      expect.objectContaining({ kind: { type: 'trigger', trigger_price: 60_000, above: true } }),
      expect.objectContaining({ kind: { type: 'trigger', trigger_price: 60_000, above: true } }),
    ]);
  });

  it('refuses what Arch does not hold', () => {
    const smaller = request(STOP, 'sell', triggerAt('stop', '46000', '43700'), { ...withEntry, size: '0.0002' });
    for (const orders of [
      [],
      [request(ENTRY, 'buy', atMarket('49900')), stop],
      [entry, smaller],
      [entry, stop, { ...stop, orderId: TAKE_PROFIT }],
      [stop, entry],
      [request(ENTRY, 'buy', atMarket('49900'), { leverage: null })],
      [request(ENTRY, 'buy', atMarket('49900'), { leverage: 41 })],
      [request(ENTRY, 'buy', atMarket('49900.5'))],
      [request(ENTRY, 'buy', atMarket('49900'), { size: '0.0000004' })],
      [request(ENTRY, 'buy', triggerAt('stop', '52000', '53000'))],
      [{ ...entry, instrument: instrumentOf('ETH') }],
      [{ ...entry, instrument: { ...entry.instrument, venueRef: 'BTC' } }],
    ]) {
      expect(() => build(...orders)).toThrow(VenueRefusedError);
    }
  });

  it('cancels by the id of the exchange, and leaves for later an order without one', () => {
    const one = { instrument: instrumentOf('BTC'), type: limitAt('48000'), withEntry: false };
    const actions = venueOf(quiet).cancelActions(
      [
        { ...one, orderId: ENTRY, venueOrderId: '1384286' },
        { ...one, orderId: STOP, venueOrderId: 'n1798372535558337:sl' },
        { ...one, orderId: TAKE_PROFIT, venueOrderId: null },
      ],
      recordedAt,
    );
    expect(actions.map((a) => [a.action, a.orderIds])).toEqual([
      [{ type: 'arch-cancel', order_id: 1_384_286 }, [ENTRY]],
    ]);
  });
});

describe('sending to Arch', () => {
  const atMarketNow = () => signedAs(build(request(ENTRY, 'buy', atMarket('49900')))[0]);
  const submit = (status: number, body: unknown, signed = atMarketNow(), path = '/orders') => {
    const { fetch, sent } = posting(path, status, body);
    return { outcome: venueOf(fetch).submit(TRADER, signed), sent };
  };

  it('sends the body as signed, and knows an order filled as it arrived by its number', async () => {
    const { outcome, sent } = submit(200, answer({ status: 'filled', order_id: null }));
    await expect(outcome).resolves.toEqual([{ status: 'filled', venueOrderId: `n${String(NONCE)}` }]);
    expect(sent).toEqual([{ ...BODY, signer: 'c3'.repeat(32), signature: 'ab'.repeat(64) }]);
  });

  it('tells the ids of an order and its exits before they are sent', () => {
    const own = `n${String(NONCE)}`;
    const venue = venueOf(quiet);
    expect(venue.sentAs(atMarketNow())).toEqual([own]);
    expect(venue.sentAs(signedEntry)).toEqual([own, `${own}:tp`, `${own}:sl`]);
    const onlyStop = signedAs(build(entry, stop)[0], { order: {}, take_profit: 0, stop_loss: 1 });
    expect(venue.sentAs(onlyStop)).toEqual([own, `${own}:sl`]);
  });

  it('knows a refusal from an order that may be there', async () => {
    const reasonFor = async (status: number, error: string): Promise<unknown> =>
      submit(status, refusal(error)).outcome.then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(await reasonFor(422, 'price_limit')).toMatchObject({
      reason: 'rejected',
      message: 'because of price_limit',
    });
    expect(await reasonFor(422, 'insufficient_margin')).toMatchObject({ reason: 'insufficient-margin' });
    // Arch took nothing, but whoever stands before it answers the same way.
    expect(await reasonFor(503, 'stopping')).toBeInstanceOf(ProviderError);
    // Its number is used: it is there already.
    expect(await reasonFor(422, 'nonce_used')).toBeInstanceOf(ProviderError);
  });

  it('is done with a cancel of an order that is over already', async () => {
    const [cancel] = venueOf(quiet).cancelActions(
      [{ instrument: entry.instrument, orderId: ENTRY, type: limitAt('1'), withEntry: false, venueOrderId: '7' }],
      recordedAt,
    );
    const send = (status: number, body: unknown) => submit(status, body, signedAs(cancel), '/orders/cancel').outcome;
    await expect(send(200, { account: {} })).resolves.toEqual([{ status: 'done' }]);
    await expect(send(422, refusal('unknown_order'))).resolves.toEqual([{ status: 'done' }]);
    await expect(send(422, refusal('not_authorized'))).rejects.toBeInstanceOf(VenueRefusedError);
  });
});

describe('orders read back from Arch', () => {
  const venue = venueOf(recorded);
  let fills: Awaited<ReturnType<typeof venue.fills>>;
  beforeAll(async () => {
    fills = await venue.fills(TRADER, new Date(recordedAt.getTime() - 2 * 86_400_000));
  });

  it('lists the open ones with the exits that wait for them', async () => {
    const open = await venue.openOrders(TRADER);
    const resting = open.filter((o) => o.sentAs?.startsWith('n1798291803187797'));
    expect(resting).toMatchObject([
      { venueOrderId: '1348792', side: 'buy', size: '0.3016', price: '1513.7', reduceOnly: false },
      { venueOrderId: 'n1798291803187797:tp', side: 'sell', size: '0.3016', price: '1646.15', reduceOnly: true },
      { venueOrderId: 'n1798291803187797:sl', side: 'sell', price: '1513.32', reduceOnly: true },
    ]);
    // A stop sent on its own has its own number.
    expect(open.find((o) => o.venueOrderId === '1349483')?.sentAs).toBe('n1798292951457414');
  });

  const fillOf = (id: string) => fills.find((f) => f.id === id);

  it('tells whose a trade is: filled as it arrived, resting, or an exit placed by its entry', () => {
    expect(fillOf('111459')).toMatchObject({
      sentAs: 'n1798353162202611',
      venueOrderId: 'n1798353162202611',
      side: 'buy',
      size: '1.3119',
      price: '1577.48',
      fee: '0.4139',
      kind: 'trade',
    });
    expect(fillOf('119056')).toMatchObject({ sentAs: 'n1798386395143253', venueOrderId: '1389158' });
    expect(fillOf('119057')).toMatchObject({
      sentAs: 'n1798386395143253:sl',
      venueOrderId: '1396150',
      side: 'sell',
      closedPnl: '-0.71526',
    });
  });

  it('knows by their trades alone those the exchange has forgotten', () => {
    // Its history no longer has them: the ones filled as they arrived have no id at all.
    expect(fillOf('105440')).toMatchObject({ venueOrderId: '1349529', sentAs: undefined });
    expect(fillOf('103631')).toMatchObject({ venueOrderId: 'fill:103631', sentAs: undefined });
  });

  it('calls a liquidation by its name', async () => {
    const rows = (bodyOf(`/fills?account=${TRADER}`) as { kind: string }[]).map((f) => ({ ...f, kind: 'liquidation' }));
    const url = `${ARCH_API_URL}/fills?account=${TRADER}`;
    const fetch: FetchFn = (asked, init) =>
      asked === url ? Promise.resolve(jsonResponse(200, rows)) : recorded(asked, init);
    const [first] = await venueOf(fetch).fills(TRADER, new Date(0));
    expect(first).toMatchObject({ kind: 'liquidation', sentAs: undefined });
    expect(first?.venueOrderId).toMatch(/^(?:fill:)?\d+$/);
  });

  it('says what became of each order', async () => {
    const find = (over: Partial<OrderToFind>) => venue.findOrder(TRADER, toFind(over));
    // Waiting with its entry, then placed under an id of its own.
    await expect(find({ sentAs: 'n1798291803187797:sl' })).resolves.toEqual({
      venueOrderId: 'n1798291803187797:sl',
      status: 'open',
      reason: null,
    });
    const placed = 'n1798386395143253:sl';
    await expect(find({ sentAs: placed, venueOrderId: placed })).resolves.toEqual({
      venueOrderId: placed,
      successorId: '1396150',
      status: 'filled',
      reason: null,
    });
    await expect(find({ sentAs: 'n1798386395143253:tp' })).resolves.toEqual({
      venueOrderId: '1396149',
      status: 'cancelled',
      reason: 'nothing was left to close',
    });
    await expect(find({ sentAs: 'n1798353162202611' })).resolves.toMatchObject({ status: 'filled' });
    // Known and over, but no longer in the history: its trades still say it filled.
    await expect(find({ venueOrderId: '1349529' })).resolves.toMatchObject({ status: 'filled' });
    await expect(find({ venueOrderId: '1' })).resolves.toMatchObject({ status: 'cancelled' });
    await expect(venue.findOrder(ISOLATED_TRADER, toFind({ venueOrderId: '1392954' }))).resolves.toEqual({
      venueOrderId: '1392954',
      status: 'cancelled',
      reason: null,
    });
  });

  it('ends the exits of an entry that ended without a trade', async () => {
    const url = `${ARCH_API_URL}/orders/history?account=${TRADER}`;
    const cancelled = {
      ...{ id: 5, nonce: '77', market: 0, side: 'buy', kind: { type: 'limit' }, lots: 9, limit_price: 1 },
      ...{ reduce_only: false, placed_at_ms: 1, closed_at_ms: 2, filled: 0, state: 'cancelled' },
    };
    const fetch: FetchFn = (asked, init) =>
      asked === url ? Promise.resolve(jsonResponse(200, [cancelled])) : recorded(asked, init);
    await expect(venueOf(fetch).findOrder(TRADER, toFind({ sentAs: 'n77:sl' }))).resolves.toEqual({
      venueOrderId: 'n77:sl',
      status: 'cancelled',
      reason: 'its entry did not fill',
    });
  });

  it('reads an isolated position with the leverage its margin gives', async () => {
    const { positions } = await venue.account(ISOLATED_TRADER);
    expect(positions).toEqual([
      { market: market('SOL'), size: '0.267', entryPrice: '61.753', liquidationPrice: '53.001', leverage: 7 },
      { market: market('ENA'), size: '82', entryPrice: '0.134026', liquidationPrice: '0.104237', leverage: 5 },
    ]);
  });

  it('reads a wallet that never deposited as empty', async () => {
    const fetch: FetchFn = (url, init) => {
      if (url.endsWith('/markets')) return recorded(url, init);
      const known = url.includes('/account?');
      return Promise.resolve(known ? jsonResponse(422, refusal('unknown_account')) : jsonResponse(200, []));
    };
    const empty = venueOf(fetch);
    await expect(empty.account(NO_ACCOUNT)).resolves.toEqual({ equity: '0', withdrawable: '0', positions: [] });
    await expect(empty.openOrders(NO_ACCOUNT)).resolves.toEqual([]);
    await expect(empty.fills(NO_ACCOUNT, new Date(0))).resolves.toEqual([]);
  });
});
