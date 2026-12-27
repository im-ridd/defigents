import { decimal, IMPERIAL, perpAssetId, VenueRefusedError, type OrderToFind } from '@defigents/core';
import { ProviderError, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeMarketStreamContract,
  describeVenueAdapterContract,
  jsonResponse,
  ManualClock,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { IMPERIAL_API_URL, ImperialMarketStream } from './index.ts';
import { TRADING_ACCOUNT } from './test-addresses.ts';
import {
  atMarket,
  ENTRY,
  fixture,
  instrumentOf,
  limitAt,
  posting,
  quietFetch,
  recordedAt,
  recordedFetch,
  request,
  signedAs,
  signInAnswers,
  STOP,
  TAKE_PROFIT,
  triggerAt,
  venueOf,
} from './testing.ts';

const BTC = perpAssetId(IMPERIAL, 'BTC');
const HYPE = perpAssetId(IMPERIAL, 'HYPE');
/** Of the recorded account: the take profit of its HYPE short, and the stop that closed the one before. */
const RESTING = '8UE2giLqAgpAsZLuvZRhHRY1By3sSDT6asGnxGGKEz8e';
const FIRED = 'AGwEiL6MKBWPSgHcBMv4iTmh1a9DeshwwB6g6YP8RM1v';

const quiet = venueOf(quietFetch);
const withEntry = { reduceOnly: true, parentId: ENTRY };
// The recorded mark of BTC is 49,410.9.
const entry = request(ENTRY, 'buy', atMarket('49900'));
const takeProfit = request(TAKE_PROFIT, 'sell', triggerAt('take-profit', '52000', '51500'), withEntry);
const stop = request(STOP, 'sell', triggerAt('stop', '47000', '46000'), withEntry);

const order = (over: Record<string, unknown>) => ({
  success: true,
  makerOnly: false,
  postOnlyRejected: false,
  wouldCross: false,
  ...over,
});
const placed = (orderPda: string) => order({ orderPda });
const batchAnswer = { entry: order({ signature: 'tx-entry' }), closeOrders: [placed(RESTING), placed(FIRED)] };
const signedEntry = signedAs(quiet.orderActions([entry, takeProfit, stop], recordedAt)[0]);

const known: OrderToFind = {
  id: TAKE_PROFIT,
  venueOrderId: null,
  sendBy: new Date(1_798_294_000_000 + 25_000),
  intent: request(TAKE_PROFIT, 'buy', triggerAt('take-profit', '67', '69'), {
    symbol: 'HYPE',
    reduceOnly: true,
    size: '4.81',
  }).intent,
};

const historyUrl = fixture.exchanges.find((e) => e.request.url.includes('/order-history?'))?.request.url ?? '';
const reading: FetchFn = (url, init) => recordedFetch(url.includes('/order-history?') ? historyUrl : url, init);

describeVenueAdapterContract('ImperialVenue', {
  create: (fetch, clock) => venueOf(fetch, clock),
  recordedAt,
  instruments: recordedFetch,
  marks: recordedFetch,
  orders: [entry, takeProfit, stop],
  unsupported: request(STOP, 'sell', limitAt('52000'), { reduceOnly: true }),
  settings: null,
  submitted: {
    signed: signedEntry,
    fetch: posting({ ...signInAnswers, '/mobile/orders/batch': [[200, batchAnswer]] }).fetch,
    statuses: ['filled', 'open', 'open'],
  },
  refused: {
    signed: signedEntry,
    fetch: posting({
      ...signInAnswers,
      '/mobile/orders/batch': [[400, { error: 'Validation error', errorCode: 'IncompatibleBatch' }]],
    }).fetch,
  },
  outage: posting({ ...signInAnswers, '/mobile/orders/batch': [[500, {}]] }).fetch,
  account: { address: TRADING_ACCOUNT, since: new Date(fixture.since), fetch: recordedFetch },
  lookup: {
    // The history is asked from the time each order left: the recorded one answers for all.
    fetch: reading,
    known,
    unknown: {
      ...known,
      intent: request(STOP, 'buy', triggerAt('stop', '71', '72'), { symbol: 'HYPE', reduceOnly: true }).intent,
    },
  },
});

describeMarketStreamContract('ImperialMarketStream', {
  create: (connect, clock) => new ImperialMarketStream({ id: 'imperial-stream', connect, clock }),
  recordedAt: new Date(recordedAt.getTime() + 3_600_000),
  markets: [BTC, HYPE],
  messages: fixture.stream,
});

describe('ImperialVenue actions (built, never signed)', () => {
  it('writes an entry with its exits as one action, its leverage inside', () => {
    const [action, ...others] = quiet.orderActions([entry, takeProfit, stop], recordedAt);
    expect(others).toEqual([]);
    expect(action?.orderIds).toEqual([ENTRY, TAKE_PROFIT, STOP]);
    expect(action?.action).toEqual({
      type: 'open',
      symbol: 'BTC',
      entry: { kind: 'market', id: ENTRY, side: 'buy', size: '0.0004', price: '49900', leverage: 5 },
      exits: [
        { kind: 'take-profit', id: TAKE_PROFIT, side: 'sell', size: '0.0004', trigger: '52000', price: '51500' },
        { kind: 'stop', id: STOP, side: 'sell', size: '0.0004', trigger: '47000', price: '46000' },
      ],
    });
  });

  it('writes one action for each order on its own', () => {
    const close = request(ENTRY, 'sell', atMarket('49000'), { reduceOnly: true });
    const later = request(STOP, 'sell', triggerAt('stop', '47000', '46000'), { reduceOnly: true });
    expect(quiet.orderActions([close, later], recordedAt).map((a) => a.action.type)).toEqual(['close', 'protect']);
  });

  it('refuses what Imperial does not hold: partial exits with an entry, no leverage, post-only, closing limits', () => {
    const smaller = request(STOP, 'sell', triggerAt('stop', '47000', '46000'), { ...withEntry, size: '0.0002' });
    const twoStops = [entry, stop, { ...stop, orderId: TAKE_PROFIT }];
    const postOnly = request(ENTRY, 'buy', { kind: 'limit', price: decimal('49000'), timeInForce: 'post-only' });
    for (const orders of [
      [entry, smaller],
      twoStops,
      [request(ENTRY, 'buy', atMarket('49900'), { leverage: null })],
      [request(ENTRY, 'buy', atMarket('49900'), { leverage: 41 })],
      [postOnly],
      [request(ENTRY, 'sell', limitAt('52000'), { reduceOnly: true })],
      [],
    ]) {
      expect(() => quiet.orderActions(orders, recordedAt)).toThrow(VenueRefusedError);
    }
  });

  it('cancels by the address of the order, and leaves for later one that has none yet', () => {
    const one = { instrument: instrumentOf('BTC'), type: limitAt('49000'), withEntry: false };
    const actions = quiet.cancelActions(
      [
        { ...one, orderId: ENTRY, venueOrderId: RESTING },
        { ...one, orderId: STOP, venueOrderId: null },
      ],
      recordedAt,
    );
    expect(actions.map((a) => a.action)).toEqual([{ type: 'cancel', symbol: 'BTC', id: ENTRY, order: RESTING }]);
  });
});

describe('ImperialVenue sending', () => {
  const sending = async (orders: Parameters<typeof quiet.orderActions>[0], answers: Parameters<typeof posting>[0]) => {
    const { fetch, posts } = posting({ ...signInAnswers, ...answers });
    const outcomes = await venueOf(fetch).submit(TRADING_ACCOUNT, signedAs(quiet.orderActions(orders, recordedAt)[0]));
    return { outcomes, sent: posts.at(-1), posts };
  };

  it('sends an entry at market in dollars, within the worst price, its exits next to it', async () => {
    const { sent, posts } = await sending([entry, takeProfit, stop], { '/mobile/orders/batch': [[200, batchAnswer]] });
    expect(posts.map((p) => p.path)).toEqual(['/mobile/connect', '/mobile/exchange', '/mobile/orders/batch']);
    expect(sent?.token).toBe('Bearer token-1');
    const common = { wallet: TRADING_ACCOUNT, symbol: 'BTC', side: 0, profileIndex: 0, underwriter: 7, priority: 0 };
    // From 49,410.9 to 49,900 is 98.99 bps: 98, never more.
    expect(sent?.body.entry).toEqual({
      ...common,
      requestedHedgeVenue: 0,
      action: 0,
      orderType: 0,
      // 0.0004 BTC and half a lot, at the mark: Imperial takes no size in coins at market.
      sizeUsd: 20_011_415,
      collateralAmount: 4_002_283,
      leverage: 5,
      marketPrice: 49_410_900_000,
      triggerPrice: 0,
      triggerCondition: 0,
      slippageBps: 98,
      extraData: { sunriseSeat: 1 },
    });
    const exit = {
      ...common,
      requestedHedgeVenue: 0,
      action: 1,
      orderType: 2,
      sizeUsd: 0,
      closeBps: 10_000,
      collateralAmount: 0,
    };
    expect(sent?.body.closeOrders).toEqual([
      {
        ...exit,
        marketPrice: 52_000_000_000,
        triggerPrice: 52_000_000_000_000,
        triggerCondition: 0,
        slippageBps: 96,
        extraData: { closeRole: 'tp', sunriseSeat: 1 },
      },
      {
        ...exit,
        marketPrice: 47_000_000_000,
        triggerPrice: 47_000_000_000_000,
        triggerCondition: 1,
        slippageBps: 212,
        extraData: { closeRole: 'sl', sunriseSeat: 1 },
      },
    ]);
  });

  it('sends a limit order that gives exactly the coins asked', async () => {
    const limit = request(ENTRY, 'sell', limitAt('51234.5'));
    const { sent, outcomes } = await sending([limit], { '/mobile/orders': [[200, placed(RESTING)]] });
    expect(outcomes).toEqual([{ status: 'open', venueOrderId: RESTING }]);
    expect(sent?.body).toMatchObject({
      side: 1,
      action: 0,
      orderType: 1,
      sizeUsd: 20_493_800,
      collateralAmount: 4_098_760,
      triggerPrice: 51_234_500_000_000,
      triggerCondition: 0,
    });
  });

  it('closes all of the position held, that one and no later one', async () => {
    const close = request(ENTRY, 'buy', atMarket('71'), { symbol: 'HYPE', reduceOnly: true, size: '4.81' });
    const { sent, outcomes } = await sending([close], { '/mobile/orders': [[200, order({ signature: 'tx-close' })]] });
    expect(outcomes).toEqual([{ status: 'filled', venueOrderId: 'tx-close' }]);
    expect(sent?.body).toMatchObject({
      side: 1,
      action: 1,
      orderType: 0,
      closeBps: 10_000,
      // What the position was worth at its entry, and its margin: with none Imperial refuses the close.
      sizeUsd: 336_453_600,
      collateralAmount: 3_366_355,
      slippageBps: 151,
      extraData: { sunriseSeat: 2, sunrisePositionEpoch: 486_224_243 },
    });
  });

  it('puts a stop on the position held, on its side of the price', async () => {
    const later = request(STOP, 'buy', triggerAt('stop', '70.4', '71.4'), {
      symbol: 'HYPE',
      reduceOnly: true,
      size: '4.81',
    });
    const { sent } = await sending([later], { '/mobile/orders': [[200, placed(RESTING)]] });
    expect(sent?.body).toMatchObject({
      closeBps: 10_000,
      sizeUsd: 336_453_600,
      collateralAmount: 0,
      triggerCondition: 0,
      extraData: { closeRole: 'sl', sunriseSeat: 2, sunrisePositionEpoch: 486_224_243 },
    });
  });

  const ofHype = (size: string, reduceOnly = true) => ({ symbol: 'HYPE', reduceOnly, size });

  it('closes a part of it by its share, with the dollars and the margin of that part', async () => {
    const close = request(ENTRY, 'buy', atMarket('71'), ofHype('2.4'));
    const { sent } = await sending([close], { '/mobile/orders': [[200, order({ signature: 'tx-close' })]] });
    expect(sent?.body).toMatchObject({
      action: 1,
      orderType: 0,
      // 2.4 of 4.81 coins, rounded up: cut to the lot, never less than asked.
      closeBps: 4990,
      sizeUsd: 168_051_928,
      collateralAmount: 1_679_812,
    });
  });

  it('puts an exit on a part of it by its dollars at the entry, which stay the same coins', async () => {
    const half = request(STOP, 'buy', triggerAt('stop', '70.4', '71.4'), ofHype('2.4'));
    const { sent } = await sending([half], { '/mobile/orders': [[200, placed(RESTING)]] });
    expect(sent?.body).toMatchObject({ sizeUsd: 168_051_928, extraData: { closeRole: 'sl', sunriseSeat: 2 } });
    expect(sent?.body).not.toHaveProperty('closeBps');
  });

  it.each(['4.78', '4.81', '5'])('takes %s of 4.81 coins as all of them: an entry in dollars drifts', async (size) => {
    const close = request(ENTRY, 'buy', atMarket('71'), ofHype(size));
    const { sent } = await sending([close], { '/mobile/orders': [[200, order({ signature: 'tx-close' })]] });
    expect(sent?.body).toMatchObject({ closeBps: 10_000, sizeUsd: 336_453_600 });
  });

  it('adds to a position with the margin of the order alone, and exits for its coins alone', async () => {
    const add = request(ENTRY, 'sell', limitAt('72'), ofHype('1', false));
    const target = request(TAKE_PROFIT, 'buy', triggerAt('take-profit', '65', '66'), {
      ...ofHype('1'),
      parentId: ENTRY,
    });
    const { sent } = await sending([add, target], {
      '/mobile/orders/batch': [[200, { entry: placed(RESTING), closeOrders: [placed(FIRED)] }]],
    });
    expect(sent?.body.entry).toMatchObject({ action: 0, sizeUsd: 72_000_000, collateralAmount: 14_400_000 });
    const [exit] = sent?.body.closeOrders as Record<string, unknown>[];
    // At the entry the position will have: (336.4536 + 72) / 5.81 dollars a coin.
    expect(exit).toMatchObject({ sizeUsd: 70_477_579, extraData: { closeRole: 'tp', sunriseSeat: 1 } });
    expect(exit).not.toHaveProperty('closeBps');
  });

  it('sends nothing for a price already passed, or no position', async () => {
    const refusedWith = async (orders: Parameters<typeof quiet.orderActions>[0]) => {
      const { fetch, posts } = posting(signInAnswers);
      const sent = venueOf(fetch).submit(TRADING_ACCOUNT, signedAs(quiet.orderActions(orders, recordedAt)[0]));
      await expect(sent).rejects.toBeInstanceOf(VenueRefusedError);
      expect(posts).toEqual([]);
    };
    await refusedWith([request(ENTRY, 'buy', atMarket('49400'))]);
    await refusedWith([request(ENTRY, 'sell', atMarket('49000'), { symbol: 'BTC', reduceOnly: true })]);
  });

  it('sends nothing once the permission is over, nor when Imperial cannot be read', async () => {
    const { fetch, posts } = posting(signInAnswers);
    const late = venueOf(fetch, new ManualClock(recordedAt.getTime() + 31_000));
    await expect(late.submit(TRADING_ACCOUNT, signedEntry)).rejects.toThrow(/nothing was sent/);
    expect(posts).toEqual([]);
    const down = venueOf(constantFetch(500, {}));
    await expect(down.submit(TRADING_ACCOUNT, signedEntry)).rejects.toMatchObject({ reason: 'rate-limited' });
  });

  it('tells a refusal, an answer Imperial itself is not sure of, and an exit lost after its entry', async () => {
    const answer = (entryAnswer: unknown, closeOrders: unknown[] = []) =>
      sending([entry, stop], { '/mobile/orders/batch': [[200, { entry: entryAnswer, closeOrders }]] });
    const poor = order({ success: false, error: 'Not enough USDC', errorCode: 'InsufficientBalance' });
    await expect(answer(poor)).rejects.toMatchObject({ reason: 'insufficient-margin', message: 'Not enough USDC' });
    const unsure = order({ success: false, submissionOutcome: 'unknown', signature: 'tx' });
    await expect(answer(unsure)).rejects.toBeInstanceOf(ProviderError);
    const { outcomes } = await answer(order({ signature: 'tx-entry' }), [unsure]);
    expect(outcomes).toEqual([{ status: 'filled', venueOrderId: 'tx-entry' }, { status: 'unknown' }]);
    const denied = await answer(order({ signature: 'tx-entry' }), [order({ success: false, error: 'Paused' })]);
    expect(denied.outcomes[1]).toEqual({ status: 'rejected', reason: 'Paused' });
  });

  it('cancels an order by its address', async () => {
    const { fetch, posts } = posting({ ...signInAnswers, '/mobile/orders/cancel': [[200, order({})]] });
    const [cancel] = quiet.cancelActions(
      [
        {
          instrument: instrumentOf('BTC'),
          orderId: ENTRY,
          type: limitAt('1'),
          withEntry: false,
          venueOrderId: RESTING,
        },
      ],
      recordedAt,
    );
    expect(await venueOf(fetch).submit(TRADING_ACCOUNT, signedAs(cancel))).toEqual([{ status: 'done' }]);
    expect(posts.at(-1)?.body).toEqual({ wallet: TRADING_ACCOUNT, profileIndex: 0, orderPda: RESTING });
  });
});

describe('ImperialVenue reads (recorded on a public account)', () => {
  const venue = venueOf(reading);

  it('opens positions on the coins written here that trade enough, and knows the others', async () => {
    const bySymbol = new Map((await venue.instruments()).map((i) => [i.symbol, i]));
    expect(bySymbol.get('BTC')).toMatchObject({
      market: BTC,
      lot: '0.00001',
      price: { kind: 'tick', tick: '0.1' },
      minNotional: '15',
      maxLeverage: 232,
    });
    expect(bySymbol.get('BTC')?.closeOnly).toBeUndefined();
    expect(bySymbol.get('WIF')?.closeOnly).toMatch(/most traded/);
  });

  it('reads positions in coins, signed, and the account as cash, margin, profit and funding', async () => {
    const account = await venue.account(TRADING_ACCOUNT);
    expect(account.positions.map((p) => [p.market, p.size])).toEqual([
      [HYPE, '-4.81'],
      [BTC, '-0.15574'],
    ]);
    const margin = 3.366355 + 140.934209;
    const profit = (69.948773389 - 69.9295) * 4.81 + (50170.13942542 - 49406.2) * 0.15574;
    const funding = 0.005146 + 0.395879;
    expect(Number(account.equity)).toBeCloseTo(Number(account.withdrawable) + margin + profit + funding, 4);
  });

  it('reads trades by the address of the order they filled, or by their transaction', async () => {
    const fills = await venue.fills(TRADING_ACCOUNT, new Date(fixture.since));
    const fired = fills.find((f) => f.venueOrderId === FIRED);
    expect(fired).toMatchObject({ market: HYPE, side: 'buy', size: '16.29', price: '69.9713' });
    // A short closed above its entry: Imperial writes the loss without its sign.
    expect(fired?.closedPnl).toBe('-7.847969');
    const liquidated = fills.find((f) => f.kind === 'liquidation');
    expect(liquidated?.closedPnl).toBe('-11.457067');
    expect(fills.at(-1)).toMatchObject({ market: HYPE, side: 'sell', size: '4.81', kind: 'trade', closedPnl: '0' });
    expect(fills.some((f) => f.kind === 'liquidation')).toBe(true);
  });

  it('reads funding as money received or paid', async () => {
    const funding = await venue.funding(TRADING_ACCOUNT, new Date(fixture.since));
    const paid = funding.find((f) => f.market === perpAssetId(IMPERIAL, 'ZEC') && f.amount === '-0.002827');
    expect(paid?.size.startsWith('-')).toBe(false);
    expect(paid?.rate).toBe('0.000000003381');
  });
});

describe('ImperialVenue looking orders up', () => {
  const venue = venueOf(reading);
  const find = (over: Partial<OrderToFind>) => venue.findOrder(TRADING_ACCOUNT, { ...known, ...over });

  it('finds an order whose answer was lost by what it is, then by its address', async () => {
    expect(await find({})).toEqual({ venueOrderId: RESTING, status: 'open', reason: null });
    expect(await find({ venueOrderId: RESTING })).toMatchObject({ status: 'open' });
    expect(await find({ taken: new Set([RESTING]) })).toBeNull();
    // Placed before this one left: not it.
    expect(await find({ sendBy: new Date(1_798_294_000_000 + 60_000) })).toBeNull();
  });

  it('says that a stop which fired closed everything', async () => {
    const intent = request(STOP, 'buy', triggerAt('stop', '69.96', '72'), {
      symbol: 'HYPE',
      reduceOnly: true,
      size: '16.29',
    }).intent;
    expect(await find({ venueOrderId: FIRED, intent })).toEqual({
      venueOrderId: FIRED,
      status: 'filled',
      reason: null,
    });
  });

  it('says that a stop which fired closed nothing', async () => {
    const raw = fixture.exchanges.find((e) => e.request.url.endsWith(FIRED))?.response.body as Record<string, unknown>;
    const empty = venueOf(constantFetch(200, { ...raw, filledSizeUsd: null, avgFillPrice: null }));
    const view = await empty.findOrder(TRADING_ACCOUNT, { ...known, venueOrderId: FIRED });
    expect(view).toMatchObject({ status: 'cancelled', reason: 'it triggered, but nothing was traded' });
  });

  it('finds an order at market by its trade, which may have another transaction', async () => {
    const intent = request(ENTRY, 'sell', atMarket('69'), { symbol: 'HYPE', size: '4.81' }).intent;
    const sent = { intent, sendBy: new Date(1_798_293_977_000 + 25_000) };
    const lost = await find(sent);
    expect(lost).toMatchObject({ status: 'filled', reason: null });
    expect(await find({ ...sent, venueOrderId: 'another-transaction' })).toEqual({
      venueOrderId: 'another-transaction',
      status: 'filled',
      reason: null,
      successorId: lost?.venueOrderId,
    });
    // Dollars turned into coins come out a little under or over what was asked.
    for (const size of ['4.79', '4.83']) {
      expect(await find({ ...sent, intent: { ...intent, size: decimal(size) } })).toMatchObject({ status: 'filled' });
    }
    const larger = { ...intent, size: decimal('6') };
    expect(await find({ ...sent, intent: larger })).toMatchObject({ status: 'cancelled', reason: 'filled in part' });
    expect(await find({ ...sent, intent: { ...intent, size: decimal('4') } })).toBeNull();
    // Known to be of another order of ours, one just like it.
    expect(await find({ ...sent, taken: new Set([lost?.venueOrderId ?? '']) })).toBeNull();
  });

  it('never takes a stop that fired for an order at market', async () => {
    const fired = (await venue.fills(TRADING_ACCOUNT, new Date(fixture.since))).find((f) => f.venueOrderId === FIRED);
    if (fired === undefined) throw new Error('no such trade');
    const intent = request(ENTRY, 'buy', atMarket('72'), { symbol: 'HYPE', reduceOnly: true, size: fired.size }).intent;
    expect(await find({ intent, sendBy: new Date(fired.at.getTime() + 25_000) })).toBeNull();
  });

  it('gives an order Imperial answered for five minutes to be listed', async () => {
    const missing = (after: number) => {
      const fetch: FetchFn = (url) => {
        expect(url.startsWith(IMPERIAL_API_URL)).toBe(true);
        return Promise.resolve(jsonResponse(404, { error: 'Order X not found' }));
      };
      const clock = new ManualClock((known.sendBy?.getTime() ?? 0) + after);
      return venueOf(fetch, clock).findOrder(TRADING_ACCOUNT, { ...known, venueOrderId: RESTING });
    };
    expect(await missing(0)).toMatchObject({ status: 'open' });
    expect(await missing(300_000)).toBeNull();
  });
});
