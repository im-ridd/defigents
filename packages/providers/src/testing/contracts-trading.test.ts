import {
  chainId,
  chooseExecution,
  clientIdOf,
  decimal,
  HYPERLIQUID,
  lotOfDecimals,
  hyperliquidPriceRule,
  orderIdOf,
  perpAssetId,
  SwapRefusedError,
  VenueRefusedError,
  assetId,
  type ChainId,
  type Instrument,
  type MarketTick,
  type OrderToFind,
  type MarketStream,
  type SignedVenueAction,
  type SubmitOutcome,
  type SwapQuote,
  type SwapRequest,
  type SwapRouteProvider,
  type BuiltSwap,
  type UnsignedVenueAction,
  type VenueAdapter,
  type VenueCancelRequest,
  type VenueFeatures,
  type VenueOrderRequest,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../clock.ts';
import { ProviderError } from '../errors.ts';
import { DEFAULT_GATE_POLICY, ProviderGate } from '../gate.ts';
import { HttpClient, type FetchFn } from '../http.ts';
import { StreamSocket, type SocketFactory } from '../socket.ts';
import {
  describeMarketStreamContract,
  describeSwapRouteContract,
  describeVenueAdapterContract,
} from './contracts-trading.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/**
 * The execution suites run against small in-memory adapters, so the suites themselves are known to
 * pass a sound adapter before the real ones (Agents 3-5 onwards) use them.
 */

const URL = 'https://venue.test/info';
const EXCHANGE = 'https://venue.test/exchange';
const recordedAt = new Date(Date.UTC(2026, 11, 15, 12));
const ACCOUNT = '0x00000000000000000000000000000000000000aa';
const KNOWN = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const NEVER_SEEN = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';

type Json = Record<string, unknown>;

function invalid(): ProviderError {
  return new ProviderError('test-venue', 'invalid-response', 'unexpected answer');
}

function field(body: unknown, key: string): unknown {
  if (typeof body !== 'object' || body === null || !(key in body)) throw invalid();
  return (body as Json)[key];
}

function list(body: unknown, key: string): Json[] {
  const value = field(body, key);
  if (!Array.isArray(value)) throw invalid();
  return value as Json[];
}

const text = (body: unknown, key: string): string => {
  const value = field(body, key);
  if (typeof value !== 'string') throw invalid();
  return value;
};

const FEATURES: VenueFeatures = {
  postOnly: true,
  reduceOnly: true,
  triggers: true,
  trailing: false,
  twap: false,
  clientIds: true,
  scheduledCancel: false,
  subAccounts: false,
  tradingKeys: true,
  testnet: true,
  stableIds: true,
  endsExits: true,
  provenLookup: true,
  sureStops: true,
  stopMovesPerHour: null,
  exactSizes: true,
};

class TestVenue implements VenueAdapter {
  readonly id = 'test-venue';
  readonly venue = HYPERLIQUID;
  readonly network = 'testnet';
  readonly features = FEATURES;
  readonly #http: HttpClient;

  constructor(fetch: FetchFn, clock: Clock) {
    this.#http = new HttpClient(new ProviderGate(this.id, DEFAULT_GATE_POLICY, { clock }), { fetch });
  }

  #info(body: Json): Promise<unknown> {
    return this.#http.json({ url: URL, method: 'POST', body });
  }

  async instruments(): Promise<readonly Instrument[]> {
    const markets = list(await this.#info({ type: 'meta' }), 'markets');
    return markets.map((market, index) => {
      const symbol = text(market, 'symbol');
      const sizeDecimals = Number(field(market, 'szDecimals'));
      return {
        venue: this.venue,
        market: perpAssetId(this.venue, symbol),
        symbol,
        venueRef: String(index),
        kind: 'perp',
        lot: lotOfDecimals(sizeDecimals),
        price: hyperliquidPriceRule('perp', sizeDecimals),
        minNotional: decimal('10'),
        maxLeverage: Number(field(market, 'maxLeverage')),
      };
    });
  }

  async marks(): Promise<readonly MarketTick[]> {
    const marks = list(await this.#info({ type: 'marks' }), 'marks');
    return marks.map((m) => ({
      market: perpAssetId(this.venue, text(m, 'coin')),
      kind: 'mark' as const,
      price: decimal(text(m, 'px')),
      at: new Date(0),
    }));
  }

  #action(
    purpose: UnsignedVenueAction['purpose'],
    action: Json,
    orderIds: readonly string[],
    now: Date,
  ): UnsignedVenueAction {
    return {
      venue: this.venue,
      network: this.network,
      purpose,
      key: 'trading',
      action,
      orderIds,
      expiresAt: new Date(now.getTime() + 10_000),
    };
  }

  orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[] {
    for (const { intent } of orders) {
      if (chooseExecution(intent.type, intent.reduceOnly, this.features) !== 'native') {
        throw new VenueRefusedError('unsupported', `${intent.type.kind} is not held by the venue`);
      }
    }
    const written = orders.map((o) => ({
      coin: o.instrument.symbol,
      cloid: clientIdOf(o.orderId),
      size: o.intent.size,
    }));
    const ids = orders.map((o) => o.orderId);
    return [this.#action('venue-order', { type: 'order', orders: written }, ids, now)];
  }

  /** One order at a time, as some venues want. */
  cancelActions(cancels: readonly VenueCancelRequest[], now: Date): readonly UnsignedVenueAction[] {
    return cancels.map((c) => {
      const action = { type: 'cancelByCloid', coin: c.instrument.symbol, cloid: clientIdOf(c.orderId) };
      return this.#action('venue-cancel', action, [c.orderId], now);
    });
  }

  leverageActions(
    _account: string,
    { instrument: market, leverage, cross }: { instrument: Instrument; leverage: number; cross: boolean },
    now: Date,
  ): Promise<readonly UnsignedVenueAction[]> {
    const action = { type: 'leverage', coin: market.symbol, leverage, cross };
    return Promise.resolve([this.#action('venue-order', action, [], now)]);
  }

  async submit(_account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    const answer = await this.#http.json({
      url: EXCHANGE,
      method: 'POST',
      body: { action: signed.action, nonce: signed.nonce, signature: signed.signature },
    });
    if (text(answer, 'status') === 'err') throw new VenueRefusedError('rejected', 'the venue refused the action');
    return list(answer, 'statuses').map((s): SubmitOutcome => {
      const status = text(s, 'status');
      if (status === 'rejected') return { status, reason: text(s, 'reason') };
      if (status === 'open' || status === 'filled') return { status, venueOrderId: text(s, 'oid') };
      throw invalid();
    });
  }

  async findOrder(account: string, order: OrderToFind) {
    const answer = await this.#info({ type: 'orderStatus', user: account, cloid: clientIdOf(order.id) });
    if (text(answer, 'status') === 'unknownOid') return null;
    return { venueOrderId: text(answer, 'oid'), status: 'open' as const, reason: null };
  }

  async openOrders(account: string) {
    const orders = list(await this.#info({ type: 'openOrders', user: account }), 'orders');
    return orders.map((o) => ({
      venueOrderId: text(o, 'oid'),
      status: 'open' as const,
      reason: null,
      market: perpAssetId(this.venue, text(o, 'coin')),
      side: text(o, 'side') === 'B' ? ('buy' as const) : ('sell' as const),
      orderId: orderIdOf(text(o, 'cloid')),
      size: decimal(text(o, 'origSz')),
      remaining: decimal(text(o, 'sz')),
      price: decimal(text(o, 'px')),
      reduceOnly: field(o, 'reduceOnly') === true,
    }));
  }

  async fills(account: string, since: Date) {
    const fills = list(await this.#info({ type: 'fills', user: account, since: since.getTime() }), 'fills');
    return fills.map((f) => ({
      id: text(f, 'tid'),
      market: perpAssetId(this.venue, text(f, 'coin')),
      side: text(f, 'side') === 'B' ? ('buy' as const) : ('sell' as const),
      size: decimal(text(f, 'sz')),
      price: decimal(text(f, 'px')),
      fee: decimal(text(f, 'fee')),
      at: new Date(Number(field(f, 'time'))),
      orderId: orderIdOf(text(f, 'cloid')),
      venueOrderId: text(f, 'oid'),
      kind: 'trade' as const,
      closedPnl: decimal(text(f, 'closedPnl')),
    }));
  }

  async funding(account: string, since: Date) {
    const payments = list(await this.#info({ type: 'funding', user: account, since: since.getTime() }), 'payments');
    return payments.map((p) => ({
      market: perpAssetId(this.venue, text(p, 'coin')),
      at: new Date(Number(field(p, 'time'))),
      amount: decimal(text(p, 'usdc')),
      rate: decimal(text(p, 'rate')),
      size: decimal(text(p, 'szi')),
    }));
  }

  async account(account: string) {
    const state = await this.#info({ type: 'account', user: account });
    return {
      equity: decimal(text(state, 'equity')),
      withdrawable: decimal(text(state, 'withdrawable')),
      positions: [],
    };
  }
}

const info = (body: Json, answer: unknown): RecordedExchange => ({
  request: { method: 'POST', url: URL, body },
  response: { status: 200, body: answer },
});

const instrument: Instrument = {
  venue: HYPERLIQUID,
  market: perpAssetId(HYPERLIQUID, 'BTC'),
  symbol: 'BTC',
  venueRef: '0',
  kind: 'perp',
  lot: lotOfDecimals(5),
  price: hyperliquidPriceRule('perp', 5),
  minNotional: decimal('10'),
  maxLeverage: 40,
};

const order = (orderId: string, type: VenueOrderRequest['intent']['type'], reduceOnly = false): VenueOrderRequest => ({
  orderId,
  instrument,
  intent: {
    venue: HYPERLIQUID,
    market: instrument.market,
    side: 'buy',
    size: decimal('0.001'),
    type,
    reduceOnly,
    bot: null,
  },
});

const orders = [
  order(KNOWN, { kind: 'limit', price: decimal('90000'), timeInForce: 'gtc' }),
  order(
    NEVER_SEEN,
    { kind: 'trigger', trigger: 'take-profit', triggerPrice: decimal('80000'), worstPrice: decimal('80500') },
    true,
  ),
];

const toFind = (id: string): OrderToFind => {
  const { intent } = order(id, { kind: 'limit', price: decimal('90000'), timeInForce: 'gtc' });
  return { id, intent, venueOrderId: null, sendBy: null };
};

const signed = (action: UnsignedVenueAction, signature: string): SignedVenueAction => ({
  unsigned: action,
  action: action.action,
  nonce: recordedAt.getTime(),
  signature,
  signer: ACCOUNT,
  expiresAfter: action.expiresAt?.getTime() ?? null,
});
const [placing] = new TestVenue(() => Promise.reject(new Error('no call')), new ManualClock()).orderActions(
  orders,
  recordedAt,
);
if (!placing) throw new Error('no action');
const exchange = (signature: string, answer: unknown): RecordedExchange => ({
  request: { method: 'POST', url: EXCHANGE, body: { action: placing.action, nonce: recordedAt.getTime(), signature } },
  response: { status: 200, body: answer },
});

describeVenueAdapterContract('in-memory test venue', {
  create: (fetch, clock) => new TestVenue(fetch, clock),
  recordedAt,
  instruments: replayFetch([
    info(
      { type: 'meta' },
      {
        markets: [
          { symbol: 'BTC', szDecimals: 5, maxLeverage: 40 },
          { symbol: 'ETH', szDecimals: 4, maxLeverage: 25 },
        ],
      },
    ),
  ]),
  marks: replayFetch([
    info(
      { type: 'marks' },
      {
        marks: [
          { coin: 'BTC', px: '100000.5' },
          { coin: 'ETH', px: '3500.25' },
        ],
      },
    ),
  ]),
  orders,
  unsupported: order(KNOWN, { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null }, true),
  submitted: {
    signed: signed(placing, '0xgood'),
    fetch: replayFetch([
      exchange('0xgood', {
        status: 'ok',
        statuses: [
          { status: 'open', oid: '11' },
          { status: 'rejected', reason: 'no position' },
        ],
      }),
    ]),
    statuses: ['open', 'rejected'],
  },
  refused: {
    signed: signed(placing, '0xbad'),
    fetch: replayFetch([exchange('0xbad', { status: 'err', response: 'bad signature' })]),
  },
  account: {
    address: ACCOUNT,
    since: new Date(recordedAt.getTime() - 3_600_000),
    fetch: replayFetch([
      info(
        { type: 'openOrders', user: ACCOUNT },
        {
          orders: [
            {
              oid: '11',
              coin: 'BTC',
              side: 'B',
              cloid: clientIdOf(KNOWN),
              origSz: '0.001',
              sz: '0.001',
              px: '90000',
              reduceOnly: false,
            },
          ],
        },
      ),
      info(
        { type: 'fills', user: ACCOUNT, since: recordedAt.getTime() - 3_600_000 },
        {
          fills: [
            {
              tid: 't1',
              oid: '10',
              cloid: '',
              coin: 'BTC',
              side: 'B',
              sz: '0.002',
              px: '91000',
              fee: '0.05',
              closedPnl: '0',
              time: recordedAt.getTime() - 60_000,
            },
            {
              tid: 't2',
              oid: '10',
              cloid: '',
              coin: 'BTC',
              side: 'B',
              sz: '0.001',
              px: '91001',
              fee: '-0.01',
              closedPnl: '0',
              time: recordedAt.getTime() - 30_000,
            },
          ],
        },
      ),
      info(
        { type: 'funding', user: ACCOUNT, since: recordedAt.getTime() - 3_600_000 },
        {
          payments: [
            { coin: 'BTC', time: recordedAt.getTime() - 1_800_000, usdc: '-0.0123', rate: '0.0000125', szi: '0.003' },
          ],
        },
      ),
      info({ type: 'account', user: ACCOUNT }, { equity: '1000.5', withdrawable: '800' }),
    ]),
  },
  lookup: {
    fetch: replayFetch([
      info({ type: 'orderStatus', user: ACCOUNT, cloid: clientIdOf(KNOWN) }, { status: 'order', oid: '11' }),
      info({ type: 'orderStatus', user: ACCOUNT, cloid: clientIdOf(NEVER_SEEN) }, { status: 'unknownOid' }),
    ]),
    known: toFind(KNOWN),
    unknown: toFind(NEVER_SEEN),
  },
});

const solana: ChainId = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const SOL = assetId(solana, 'slip44', '501');
/** The public mint of USDC on Solana. */
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDC = assetId(solana, 'token', USDC_MINT);
const ROUTES = 'https://routes.test/build';

class TestRoutes implements SwapRouteProvider {
  readonly id = 'test-routes';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(fetch: FetchFn, clock: Clock) {
    this.#http = new HttpClient(new ProviderGate(this.id, DEFAULT_GATE_POLICY, { clock }), { fetch });
    this.#clock = clock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === solana;
  }

  async quote(request: SwapRequest): Promise<SwapQuote> {
    if (!this.supportsChain(request.chain)) throw new SwapRefusedError('unsupported', 'chain not served');
    const answer = await this.#http.json({
      url: ROUTES,
      method: 'POST',
      body: { in: request.sell, out: request.buy, amount: String(request.amount) },
    });
    if (field(answer, 'route') === null) throw new SwapRefusedError('no-route', 'no route');
    return {
      provider: this.id,
      chain: request.chain,
      sell: request.sell,
      buy: request.buy,
      sellAmount: BigInt(text(answer, 'inAmount')),
      expectedBuy: BigInt(text(answer, 'outAmount')),
      minBuy: BigInt(text(answer, 'minOut')),
      networkFeeInBuy: null,
      router: text(answer, 'program'),
      expiresAt: new Date(this.#clock.now() + 30_000),
      raw: field(answer, 'transaction'),
    };
  }

  build(request: SwapRequest, quote: SwapQuote): Promise<BuiltSwap> {
    const data = typeof quote.raw === 'string' ? quote.raw : '';
    return Promise.resolve({
      provider: this.id,
      chain: quote.chain,
      router: quote.router,
      sellAmount: quote.sellAmount,
      minBuy: quote.minBuy,
      approval: null,
      call: {
        family: 'solana',
        instructions: [{ program: quote.router, accounts: [], data }],
        lookupTables: [],
        staticAccounts: [request.wallet],
      },
      expiresAt: quote.expiresAt,
    });
  }
}

const swapRequest: SwapRequest = {
  chain: solana,
  sell: SOL,
  buy: USDC,
  amount: 1_000_000_000n,
  wallet: 'wallet',
  slippageBps: 50,
};
const routeExchange = (request: SwapRequest, answer: unknown): RecordedExchange => ({
  request: {
    method: 'POST',
    url: ROUTES,
    body: { in: request.sell, out: request.buy, amount: String(request.amount) },
  },
  response: { status: 200, body: answer },
});

describeSwapRouteContract('in-memory test routes', {
  create: (fetch, clock) => new TestRoutes(fetch, clock),
  recordedAt,
  request: swapRequest,
  fetch: replayFetch([
    routeExchange(swapRequest, {
      route: 'x',
      inAmount: '1000000000',
      outAmount: '140000000',
      minOut: '139300000',
      program: 'JUP6',
      transaction: 'AQID',
    }),
  ]),
  noRoute: {
    request: { ...swapRequest, buy: SOL },
    fetch: replayFetch([routeExchange({ ...swapRequest, buy: SOL }, { route: null })]),
  },
  unsupportedChain: chainId('eip155', '1'),
});

class TestStream implements MarketStream {
  readonly id = 'test-stream';
  readonly venue = HYPERLIQUID;
  readonly #connect: SocketFactory;

  constructor(connect: SocketFactory) {
    this.#connect = connect;
  }

  listen(listener: Parameters<MarketStream['listen']>[0]): () => void {
    const socket = new StreamSocket({
      service: this.id,
      url: 'wss://venue.test/ws',
      connect: this.#connect,
      idleMs: 60_000,
      onOpen: (send) => {
        send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
        listener.connection('up', new Date());
      },
      onEvent: (event) => {
        if (event === 'close') listener.connection('down', new Date());
      },
      onMessage: (message) => {
        const mids = field(field(JSON.parse(message), 'data'), 'mids') as Record<string, string>;
        const wanted = new Set(listener.markets());
        const ticks = Object.entries(mids)
          .map(([coin, price]) => ({
            market: perpAssetId(this.venue, coin),
            kind: 'mid' as const,
            price: decimal(price),
            at: new Date(),
          }))
          .filter((tick) => wanted.has(tick.market));
        if (ticks.length > 0) listener.ticks(ticks);
      },
    });
    socket.start();
    return () => {
      socket.stop();
    };
  }
}

describeMarketStreamContract('in-memory test stream', {
  create: (connect) => new TestStream(connect),
  recordedAt,
  markets: [perpAssetId(HYPERLIQUID, 'BTC')],
  messages: [JSON.stringify({ channel: 'allMids', data: { mids: { BTC: '97123.5', ETH: '3456.7' } } })],
});

describe('test venue', () => {
  it('reads our order id back from the client id of an open order', async () => {
    const venue = new TestVenue(
      replayFetch([
        info(
          { type: 'openOrders', user: ACCOUNT },
          {
            orders: [
              {
                oid: '1',
                coin: 'BTC',
                side: 'B',
                cloid: clientIdOf(KNOWN),
                origSz: '1',
                sz: '1',
                px: '1',
                reduceOnly: false,
              },
              { oid: '2', coin: 'BTC', side: 'A', cloid: '', origSz: '1', sz: '1', px: '1', reduceOnly: true },
            ],
          },
        ),
      ]),
      new ManualClock(),
    );
    expect((await venue.openOrders(ACCOUNT)).map((o) => o.orderId)).toEqual([KNOWN, undefined]);
  });
});
