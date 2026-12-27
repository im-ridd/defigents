import { randomUUID } from 'node:crypto';
import type {
  ClosePositionBody,
  FlattenAllResponse,
  FlattenResponse,
  LiquidationGuardBody,
  LiquidationGuardResponse,
  MoveOrderBody,
  PlacedOrderResponse,
  PlaceOrderBody,
  ProtectPositionBody,
  TradeHistoryResponse,
  TradeOrdersResponse,
  VenueMarketsResponse,
  VenueCandlesQuery,
  VenueCandleView,
  VenueCandlesRange,
  VenueCandlesResponse,
} from '@defigents/api-contract';
import {
  addDecimals,
  buildTicket,
  checkCloseAt,
  checkGuard,
  checkVenueClose,
  checkVenueTicket,
  exitsOnVenue,
  closedPositions,
  closeTicket,
  compareDecimals,
  decimal,
  DEFAULT_TICKET_OPTIONS,
  InvalidOrderError,
  isFinalStatus,
  isManagedType,
  MARKET_CANDLE_MS,
  goesOnFirst,
  loosensGuard,
  marketSymbol,
  movedEntry,
  movedExit,
  openingLimit,
  opensAgainst,
  protectPosition,
  ticketMandate,
  type AssetId,
  type DecimalString,
  type ExitInput,
  type ExitStep,
  type Instrument,
  type MarketCandleInterval,
  type OrderIntent,
  type OrderSide,
  type OrderStatus,
  type Ticket,
  type TicketExit,
  type TradingExitsAlert,
  type TradingVenue,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { ReadVenueMarketsResult, VenueMarketResult } from '@defigents/jobs';
import type { SessionContext } from '../auth/session.ts';
import { FlattenInProgressError, NotFoundError, PlatformLimitError, TradingNotEnabledError } from '../errors.ts';
import type { AgentsAccess } from './agents-access.ts';
import type { AgentsRepository } from './agents-repository.ts';
import type { ListedMarket } from './bot-view.ts';
import { exitsAlert, orderAlert, placeOf, removedExitAlert } from './order-alerts.ts';
import { checkMovable, exitsOf } from './order-moves.ts';
import type { Signer } from './signer-client.ts';
import { historyFills, historyFunding, historyResponse, namedOrders } from './trade-history.ts';
import {
  flattenView,
  intentOf,
  tradeOrderView,
  type MovedOrder,
  type NewTradeOrder,
  type OrderFamily,
  type OrderRow,
  type TradingRepository,
} from './trading-repository.ts';
import { SERVED_VENUES, servedVenue, venueWallet, type VenueWallet, type VenueWalletPath } from './trading-venues.ts';
import type { VenueGateway } from './venue-gateway.ts';

/** A market as a live bot starts on it (Agents 4-7). */
export interface BotMarket {
  readonly walletName: string;
  readonly network: 'mainnet' | 'testnet';
  readonly instrument: Instrument;
  readonly mark: DecimalString;
  /** What the wallet holds on the venue, in USDC: its perp account and its spot USDC. */
  readonly funds: DecimalString;
  /** The wallet holds a position on the market. */
  readonly held: boolean;
}

/** Tells the engine a wallet has new orders or cancels; it finds them on its own a few seconds later anyway. */
export interface EngineWaker {
  wake(ref: { tenantId: string; walletId: string }): Promise<void>;
}

export const quietWaker: EngineWaker = { wake: () => Promise.resolve() };

export interface TradingServiceDeps {
  readonly repository: TradingRepository;
  readonly agents: Pick<AgentsRepository, 'wallet' | 'activation' | 'setWorkspacePaused'>;
  readonly access: AgentsAccess;
  readonly signer: Pick<Signer, 'venueTradingAddress'>;
  readonly gateway: Pick<VenueGateway, 'markets' | 'account' | 'candles'>;
  readonly waker: EngineWaker;
  readonly network: 'mainnet' | 'testnet';
  readonly now?: () => Date;
}

/** The platform's caps on a manual order (the signer's defaults, ADR 0042); the signer enforces its own. */
export const MAX_ORDER_NOTIONAL = decimal('500');
const MAX_LEVERAGE = 20;
/** A one-time mandate lives long enough for the engine to send the order, not longer. */
const MANDATE_TTL_MS = 10 * 60_000;
const MARKETS_CACHE_MS = 5000;
/** A chart is read again at most this often, whoever asks. */
const CANDLES_CACHE_MS = 30_000;
const DAY_MS = 86_400_000;
/** Each range of the ticket's chart: its width of candle and how far back it goes (Agents 3-10c). */
const CANDLE_RANGES: Readonly<Record<VenueCandlesRange, { interval: MarketCandleInterval; spanMs: number }>> = {
  '1d': { interval: '15m', spanMs: DAY_MS },
  '1w': { interval: '1h', spanMs: 7 * DAY_MS },
  '1m': { interval: '4h', spanMs: 30 * DAY_MS },
};
/** Candles on a bot's chart: five days of hours, enough to see the levels it waits at. */
const BOT_CHART_CANDLES = 120;
/** An ended flatten stays in the orders' answer this long, so the page can say how it went. */
const FLATTEN_SHOWN_MS = 3_600_000;

function instrumentOf(venue: TradingVenue, market: VenueMarketResult): Instrument {
  return {
    venue: venue.venue,
    market: market.asset as AssetId,
    symbol: market.symbol,
    venueRef: market.venueRef,
    kind: market.kind,
    lot: decimal(market.lot),
    price:
      market.price.kind === 'tick'
        ? { kind: 'tick', tick: decimal(market.price.tick) }
        : { kind: 'significant', figures: market.price.figures, maxDecimals: market.price.maxDecimals },
    minNotional: decimal(market.minNotional),
    maxLeverage: market.maxLeverage,
    ...(market.closeOnly === undefined ? {} : { closeOnly: market.closeOnly }),
  };
}

function notTraded(venue: TradingVenue): NotFoundError {
  return new NotFoundError(`This market is not traded on ${venue.name}`);
}

function abs(value: DecimalString): DecimalString {
  return value.startsWith('-') ? decimal(value.slice(1)) : value;
}

type ExitFields = Pick<PlaceOrderBody, 'takeProfits' | 'stopLosses' | 'trailing' | 'breakevenAfterBps' | 'closeAt'>;

const optionalDecimal = (text: string | undefined): DecimalString | undefined =>
  text === undefined ? undefined : decimal(text);

const stepsOf = (steps: ExitFields['takeProfits']): readonly ExitStep[] | undefined =>
  steps?.map((step) => ({ price: decimal(step.price), percent: step.percent }));

/** The exits asked in a body, the closing time checked against now. */
function exitInput(body: ExitFields, now: Date): ExitInput {
  const closeAt = body.closeAt === undefined ? undefined : new Date(body.closeAt);
  if (closeAt !== undefined) checkCloseAt(closeAt, now);
  const { trailing } = body;
  return {
    takeProfits: stepsOf(body.takeProfits),
    stopLosses: stepsOf(body.stopLosses),
    trailing:
      trailing === undefined
        ? undefined
        : {
            distance:
              trailing.unit === 'bps'
                ? { unit: 'bps', value: trailing.value }
                : { unit: 'price', value: decimal(trailing.value) },
            activationPrice: optionalDecimal(trailing.activationPrice),
          },
    breakevenAfterBps: body.breakevenAfterBps,
    closeAt,
  };
}

/** An order that opens a position, ready to be written. */
interface Opening {
  readonly instrument: Instrument;
  readonly ticket: Ticket;
  readonly leverage: number;
  readonly replaces?: MovedOrder;
}

/** Orders that only close, and what the audit says of them. */
interface Reduction {
  readonly orders: readonly NewTradeOrder[];
  readonly replaces?: MovedOrder;
  readonly action: string;
  readonly data: Readonly<Record<string, unknown>>;
  /** Null for a close at the market: the engine tells the position closed a moment later. */
  readonly alert: TradingExitsAlert | null;
}

/** What a waiting order asks and how much of it is done. */
const waitingOf = (row: OrderRow) => ({ intent: intentOf(row), filled: decimal(row.filled) });

function executionOf(intent: OrderIntent): 'native' | 'synthetic' {
  return isManagedType(intent.type) ? 'synthetic' : 'native';
}

/** Exits as rows: sent with the entry, waiting for it to fill, or (no entry) on their own. */
function exitOrders(exits: readonly TicketExit[], entryId: string | null): NewTradeOrder[] {
  return exits.map((exit) => ({
    id: randomUUID(),
    intent: exit.intent,
    parentId: exit.withEntry ? entryId : null,
    managedBy: exit.withEntry ? null : entryId,
    leverage: null,
    execution: executionOf(exit.intent),
    inMandate: exit.withEntry,
  }));
}

/**
 * Manual orders on a venue (Agents 3-6b, ADR 0042, 0049). An order that opens risk asks for a fresh
 * passkey and carries a one-time mandate: the signer signs that order and nothing else. Closing and
 * cancelling reduce risk: no passkey, allowed while paused. The engine sends; this writes.
 */
export class TradingService {
  readonly #deps: TradingServiceDeps;
  readonly #now: () => Date;
  /** The markets of each venue, as last read. */
  readonly #markets = new Map<string, { at: number; result: ReadVenueMarketsResult }>();
  readonly #candles = new Map<string, { at: number; candles: VenueCandleView[] }>();

  constructor(deps: TradingServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async markets(session: SessionContext, at: VenueWalletPath): Promise<VenueMarketsResponse> {
    const { venue } = await this.#read(session, at);
    const { markets } = await this.#readMarkets(venue);
    return {
      venue: venue.venue,
      network: this.#deps.network,
      markets: markets.map((m) => ({
        market: m.asset,
        symbol: m.symbol,
        lot: m.lot,
        price: m.price,
        minNotional: m.minNotional,
        maxLeverage: Math.min(m.maxLeverage, MAX_LEVERAGE),
        closeOnly: m.closeOnly ?? null,
        mark: m.mark,
      })),
      maxOrderNotional: openingLimit(venue, MAX_ORDER_NOTIONAL),
      maxLeverage: MAX_LEVERAGE,
      slippageBps: DEFAULT_TICKET_OPTIONS.slippageBps,
    };
  }

  /** A listed market's candles for the ticket's chart, shared by everyone for half a minute. */
  async candles(session: SessionContext, at: VenueWalletPath, query: VenueCandlesQuery): Promise<VenueCandlesResponse> {
    const { venue } = await this.#read(session, at);
    const { markets } = await this.#readMarkets(venue);
    if (!markets.some((m) => m.asset === query.market)) throw notTraded(venue);
    const { interval, spanMs } = CANDLE_RANGES[query.range];
    return {
      market: query.market,
      range: query.range,
      candles: await this.#readCandles(venue, query.market, interval, spanMs),
    };
  }

  /** Every market the venue lists, with its price now: the bots' pages follow them. */
  async listed(venue: TradingVenue): Promise<ReadonlyMap<string, ListedMarket>> {
    const { markets } = await this.#readMarkets(venue);
    return new Map(
      markets.map((m) => [
        m.asset,
        { instrument: instrumentOf(venue, m), price: m.mark === null ? null : decimal(m.mark) },
      ]),
    );
  }

  /** The latest candles a bot decides on, for its chart. */
  chart(venue: TradingVenue, market: string, timeframe: MarketCandleInterval): Promise<VenueCandleView[]> {
    return this.#readCandles(venue, market, timeframe, BOT_CHART_CANDLES * MARKET_CANDLE_MS[timeframe]);
  }

  async #readCandles(
    venue: TradingVenue,
    market: string,
    interval: MarketCandleInterval,
    spanMs: number,
  ): Promise<VenueCandleView[]> {
    // The market's id names its venue: one key for each.
    const key = `${market} ${interval} ${String(spanMs)}`;
    const now = this.#now().getTime();
    const cached = this.#candles.get(key);
    if (cached && now - cached.at < CANDLES_CACHE_MS) return cached.candles;
    const stepMs = MARKET_CANDLE_MS[interval];
    const to = Math.floor(now / stepMs) * stepMs;
    const read = await this.#deps.gateway.candles({
      venue: venue.venue,
      network: this.#deps.network,
      market,
      interval,
      from: to - spanMs,
      to,
    });
    const candles = read.candles.map((c) => ({
      ts: new Date(c.start).toISOString(),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    this.#candles.set(key, { at: now, candles });
    return candles;
  }

  async orders(session: SessionContext, at: VenueWalletPath): Promise<TradeOrdersResponse> {
    const { ctx, venue } = await this.#read(session, at);
    const orders = await this.#deps.repository.orders(ctx, at.walletId, venue.venue, this.#deps.network);
    const flatten = await this.#latestFlatten(ctx, at.walletId, venue, this.#later(-FLATTEN_SHOWN_MS));
    return { orders: orders.map(tradeOrderView), flatten: flatten ? flattenView(flatten) : null };
  }

  /** The wallet's closed positions on the venue, rebuilt from its fills (3-10e). */
  async history(session: SessionContext, at: VenueWalletPath): Promise<TradeHistoryResponse> {
    const { ctx, venue } = await this.#read(session, at);
    const { walletId } = at;
    const { fills, funding } = await this.#deps.repository.history(ctx, walletId, venue.venue, this.#deps.network);
    const closed = closedPositions(historyFills(fills), historyFunding(funding));
    const named = await this.#deps.repository.ordersByIds(ctx, walletId, namedOrders(closed));
    // The exits the engine keeps (trailing, break-even, closing time) manage the order that closed.
    const known = new Set(named.map((o) => o.id));
    const managers = named.flatMap((o) => (o.managedBy === null || known.has(o.managedBy) ? [] : [o.managedBy]));
    const more = await this.#deps.repository.ordersByIds(ctx, walletId, [...new Set(managers)]);
    const orders = new Map([...named, ...more].map((o) => [o.id, tradeOrderView(o)]));
    return historyResponse(closed, orders);
  }

  async place(session: SessionContext, at: VenueWalletPath, body: PlaceOrderBody): Promise<PlacedOrderResponse> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, true);
    const wallet = await this.#readyToTrade(ctx, walletId, venue);
    const { instrument, mark } = await this.#market(venue, body.market);
    if (instrument.closeOnly !== undefined) throw new InvalidOrderError(instrument.closeOnly);
    const leverage = Math.min(body.leverage, instrument.maxLeverage, MAX_LEVERAGE);
    const ticket = buildTicket(instrument, mark, {
      side: body.side,
      size: decimal(body.size),
      kind: body.type,
      limitPrice: optionalDecimal(body.price),
      postOnly: body.postOnly,
      reduceOnly: false,
      ...exitInput(body, this.#now()),
    });
    return this.#open(ctx, venue, wallet, { instrument, ticket, leverage });
  }

  /**
   * Writes an entry with its exits, its one-time mandate and its alert: a new order, or one that
   * takes the place of a waiting one at another price.
   */
  async #open(
    ctx: TenantContext,
    venue: TradingVenue,
    wallet: VenueWallet,
    { instrument, ticket, leverage, replaces }: Opening,
  ): Promise<PlacedOrderResponse> {
    const walletId = wallet.row.id;
    this.#checkValue(venue, instrument, ticket);
    checkVenueTicket(venue, ticket);
    await this.#checkSameWay(ctx, venue, wallet, ticket.entry, replaces);
    const mandate = ticketMandate(randomUUID(), instrument, ticket, leverage, this.#later(MANDATE_TTL_MS));
    const entryId = randomUUID();
    const orders: NewTradeOrder[] = [
      {
        id: entryId,
        intent: ticket.entry,
        parentId: null,
        managedBy: null,
        leverage,
        execution: 'native',
        inMandate: true,
      },
      ...exitOrders(exitsOnVenue(venue, ticket), entryId),
    ];
    const rows = await this.#deps.repository.place(ctx, {
      walletId,
      network: this.#deps.network,
      mandate,
      orders,
      ...(replaces === undefined ? {} : { replaces }),
      bots: { kind: 'refuse' },
      audit: {
        action: replaces === undefined ? 'agents.trading.order' : 'agents.trading.move',
        target: walletId,
        data: {
          orderId: entryId,
          mandateId: mandate.id,
          market: instrument.market,
          side: ticket.entry.side,
          size: ticket.entry.size,
          price: ticket.price,
          leverage,
          exits: ticket.exits.length,
          ...(replaces === undefined ? {} : { replaces: replaces.orderId }),
        },
      },
      alert: orderAlert(placeOf(wallet.row.name, venue, instrument), ticket, leverage, replaces !== undefined),
    });
    await this.#wake(ctx, walletId);
    return { orders: rows.map(tradeOrderView) };
  }

  /**
   * Where an order against a position opens a second one (`TradingVenue.nets`): none against the one
   * held, or against an entry that waits. The engine looks again before it sends.
   */
  async #checkSameWay(
    ctx: TenantContext,
    venue: TradingVenue,
    wallet: VenueWallet,
    { market, side }: OrderIntent,
    replaces: MovedOrder | undefined,
  ): Promise<void> {
    if (venue.nets) return;
    const { repository, network, gateway } = this.#deps;
    const [orders, { positions }] = await Promise.all([
      repository.orders(ctx, wallet.row.id, venue.venue, network),
      gateway.account({ venue: venue.venue, network, account: wallet.account }),
    ]);
    const waiting = orders.filter(
      (o) =>
        o.market === market && !o.reduceOnly && o.id !== replaces?.orderId && !isFinalStatus(o.status as OrderStatus),
    );
    const others: OrderSide[] = [
      ...waiting.map((o) => (o.side === 'buy' ? 'buy' : 'sell')),
      ...positions.filter((p) => p.asset === market).map((p) => (p.side === 'long' ? 'buy' : 'sell')),
    ];
    if (opensAgainst(venue, side, others)) {
      throw new InvalidOrderError(
        `On ${venue.name} this order would open a second position on ${marketSymbol(market)}, against yours: close that one, or part of it, instead`,
      );
    }
  }

  /** Closes the position on a market, whole or a share of it, with a reduce-only order at the market or at a limit. */
  async close(session: SessionContext, at: VenueWalletPath, body: ClosePositionBody): Promise<PlacedOrderResponse> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    const wallet = await this.#wallet(ctx, walletId, venue);
    const position = await this.#position(venue, wallet.account, body.market);
    const { instrument, mark } = await this.#market(venue, body.market);
    const open = { side: position.side, size: abs(decimal(position.size)) };
    const limitPrice = optionalDecimal(body.price);
    const input = { percent: body.percent, limitPrice };
    checkVenueClose(venue, input);
    const ticket = closeTicket(instrument, mark, open, input);
    const orders = exitOrders([{ intent: ticket.entry, withEntry: false }], null);
    return this.#reduce(ctx, walletId, instrument, {
      orders,
      action: 'agents.trading.close',
      data: {
        orderId: orders[0]?.id,
        market: instrument.market,
        side: ticket.entry.side,
        size: ticket.entry.size,
        percent: body.percent,
        ...(limitPrice === undefined ? {} : { price: ticket.price }),
      },
      alert:
        limitPrice === undefined
          ? null
          : exitsAlert(placeOf(wallet.row.name, venue, instrument), 'added', [ticket.entry]),
    });
  }

  /**
   * Writes orders that only close: no mandate. A live bot on their market is paused: its position is
   * being handled by hand.
   */
  async #reduce(
    ctx: TenantContext,
    walletId: string,
    { market }: Instrument,
    { orders, replaces, action, data, alert }: Reduction,
  ): Promise<PlacedOrderResponse> {
    const rows = await this.#deps.repository.place(ctx, {
      walletId,
      network: this.#deps.network,
      mandate: null,
      orders,
      ...(replaces === undefined ? {} : { replaces }),
      bots: { kind: 'pause', market },
      audit: { action, target: walletId, data },
      alert,
    });
    await this.#wake(ctx, walletId);
    return { orders: rows.map(tradeOrderView) };
  }

  /**
   * Exits added to a position already open: a stop, take profits, the exits the engine keeps. They
   * only reduce it: no passkey, allowed while paused.
   */
  async protect(session: SessionContext, at: VenueWalletPath, body: ProtectPositionBody): Promise<PlacedOrderResponse> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    const wallet = await this.#wallet(ctx, walletId, venue);
    await this.#requireTrading(ctx, walletId, venue);
    const position = await this.#position(venue, wallet.account, body.market);
    const { instrument, mark } = await this.#market(venue, body.market);
    const open = { side: position.side, size: abs(decimal(position.size)) };
    const exits = protectPosition(instrument, mark, open, exitInput(body, this.#now()));
    const orders = exitOrders(exits, null);
    return this.#reduce(ctx, walletId, instrument, {
      orders,
      action: 'agents.trading.protect',
      data: { market: instrument.market, orderIds: orders.map((o) => o.id) },
      alert: exitsAlert(
        placeOf(wallet.row.name, venue, instrument),
        'added',
        exits.map((exit) => exit.intent),
      ),
    });
  }

  /**
   * Another price for a waiting order (8-4d, ADR 0053): a new order takes its place. A limit that
   * opens a position is a new order for the signer too, so it asks for the passkey and a new mandate;
   * take profits, stops and closing limits only reduce, so they do not.
   */
  async move(
    session: SessionContext,
    at: VenueWalletPath,
    orderId: string,
    body: MoveOrderBody,
  ): Promise<PlacedOrderResponse> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    const family = await this.#deps.repository.family(ctx, walletId, venue.venue, this.#deps.network, orderId);
    if (!family) throw new NotFoundError('There is no order with this id');
    checkMovable(family);
    const price = decimal(body.price);
    if (family.order.reduceOnly) return this.#moveExit(ctx, venue, walletId, family, price);
    this.#deps.access.reauth(session);
    return this.#moveEntry(ctx, venue, walletId, family, price);
  }

  async #moveEntry(
    ctx: TenantContext,
    venue: TradingVenue,
    walletId: string,
    family: OrderFamily,
    price: DecimalString,
  ): Promise<PlacedOrderResponse> {
    const { order } = family;
    const wallet = await this.#readyToTrade(ctx, walletId, venue);
    const { instrument } = await this.#market(venue, order.market);
    if (instrument.closeOnly !== undefined) throw new InvalidOrderError(instrument.closeOnly);
    const ticket = movedEntry(instrument, waitingOf(order), exitsOf(family), price);
    const leverage = Math.min(order.leverage ?? 1, instrument.maxLeverage, MAX_LEVERAGE);
    const replaces = { orderId: order.id, cancelFirst: true };
    return this.#open(ctx, venue, wallet, { instrument, ticket, leverage, replaces });
  }

  async #moveExit(
    ctx: TenantContext,
    venue: TradingVenue,
    walletId: string,
    { order }: OrderFamily,
    price: DecimalString,
  ): Promise<PlacedOrderResponse> {
    const wallet = await this.#wallet(ctx, walletId, venue);
    const position = await this.#position(venue, wallet.account, order.market);
    const { instrument, mark } = await this.#market(venue, order.market);
    const open = { side: position.side, size: abs(decimal(position.size)) };
    const intent = movedExit(instrument, mark, open, waitingOf(order), price);
    const orders = exitOrders([{ intent, withEntry: false }], null);
    return this.#reduce(ctx, walletId, instrument, {
      orders,
      replaces: { orderId: order.id, cancelFirst: !goesOnFirst(intent.type) },
      action: 'agents.trading.move',
      data: { market: instrument.market, orderId: orders[0]?.id, replaces: order.id, price },
      alert: exitsAlert(placeOf(wallet.row.name, venue, instrument), 'moved', [intent]),
    });
  }

  async cancel(session: SessionContext, at: VenueWalletPath, orderId: string): Promise<void> {
    const { walletId } = at;
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    const venue = servedVenue(at.venue);
    const { row: wallet } = await this.#wallet(ctx, walletId, venue);
    const audit = { action: 'agents.trading.cancel', target: walletId, data: { orderId } };
    const rows = await this.#deps.repository.requestCancel(ctx, walletId, orderId, audit, (order) =>
      removedExitAlert({ wallet: wallet.name, venue, market: marketSymbol(order.market) }, order),
    );
    if (rows.length === 0) throw new NotFoundError('There is no open order with this id');
    await this.#wake(ctx, walletId);
  }

  /**
   * Flatten (3-7b): the engine cancels every order of the wallet on the venue and closes every
   * position at the market until the account is flat. It only reduces risk: no passkey, allowed while paused, and the
   * wallet is not paused by it.
   */
  async flatten(session: SessionContext, at: VenueWalletPath): Promise<FlattenResponse> {
    const { walletId } = at;
    const venue = servedVenue(at.venue);
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    await this.#wallet(ctx, walletId, venue);
    const [open] = await this.#deps.repository.flatten(ctx, {
      walletId,
      venue,
      network: this.#deps.network,
      audit: { action: 'agents.trading.flatten', target: walletId, data: { venue: venue.venue } },
    });
    if (!open) throw new NotFoundError('Wallet not found');
    await this.#wake(ctx, walletId);
    return { flatten: flattenView(open) };
  }

  /** Flatten all (3-7b): pauses Agents, then flattens every active wallet on every venue. No passkey. */
  async flattenAll(session: SessionContext, tenantId: string): Promise<FlattenAllResponse> {
    const ctx = await this.#deps.access.manager(session, tenantId, false);
    const activation = await this.#deps.agents.activation(ctx);
    if (!activation?.pausedAt) {
      await this.#deps.agents.setWorkspacePaused(ctx, this.#now(), [
        { action: 'agents.paused', data: { reason: 'flatten-all' } },
      ]);
    }
    const wallets = new Set<string>();
    for (const venue of SERVED_VENUES) {
      const open = await this.#deps.repository.flatten(ctx, {
        walletId: null,
        venue,
        network: this.#deps.network,
        audit: { action: 'agents.flatten-all', data: { venue: venue.venue } },
      });
      for (const flatten of open) wallets.add(flatten.walletId);
    }
    for (const walletId of wallets) await this.#wake(ctx, walletId);
    return { wallets: wallets.size };
  }

  /** The guard's thresholds: one set per wallet, the same on every venue. */
  async guard(session: SessionContext, at: VenueWalletPath): Promise<LiquidationGuardResponse> {
    const { ctx } = await this.#read(session, at);
    const stored = await this.#deps.repository.guard(ctx, at.walletId);
    return { ...stored.guard, defaults: stored.defaults };
  }

  /**
   * The liquidation guard's thresholds (3-7b). A change that protects more needs no passkey; one
   * that protects less (off, later, smaller) does.
   */
  async setGuard(
    session: SessionContext,
    at: VenueWalletPath,
    body: LiquidationGuardBody,
  ): Promise<LiquidationGuardResponse> {
    const { walletId } = at;
    const ctx = await this.#deps.access.manager(session, at.tenantId, false);
    await this.#wallet(ctx, walletId, servedVenue(at.venue));
    checkGuard(body);
    const before = await this.#deps.repository.guard(ctx, walletId);
    if (loosensGuard(before.guard, body)) this.#deps.access.reauth(session);
    await this.#deps.repository.saveGuard(ctx, walletId, body, {
      action: 'agents.trading.guard-changed',
      target: walletId,
      data: { before: before.guard, after: body },
    });
    return { ...body, defaults: false };
  }

  /**
   * What a live bot needs to start, resume or renew its mandate on a wallet (Agents 4-7): the
   * wallet active and not paused, trading enabled, no flatten under way; the market with its price
   * now, the funds on the venue and whether the wallet holds a position on it.
   */
  async botMarket(ctx: TenantContext, walletId: string, venue: TradingVenue, market: string): Promise<BotMarket> {
    const wallet = await this.#readyToTrade(ctx, walletId, venue);
    // The mandate's band is centred on this price: read now, not from the cache.
    const { instrument, mark } = await this.#market(venue, market, true);
    const account = await this.#deps.gateway.account({
      venue: venue.venue,
      network: this.#deps.network,
      account: wallet.account,
    });
    return {
      walletName: wallet.row.name,
      network: this.#deps.network,
      instrument,
      mark,
      funds: addDecimals(decimal(account.equity), decimal(account.spotQuote)),
      held: account.positions.some((p) => p.asset === market),
    };
  }

  /** Every member may read: the venue of the path and the wallet with its account there. */
  async #read(session: SessionContext, at: VenueWalletPath): Promise<{ ctx: TenantContext; venue: TradingVenue }> {
    await this.#deps.access.member(session, at.tenantId);
    const ctx = { tenantId: at.tenantId, userId: session.userId };
    const venue = servedVenue(at.venue);
    await this.#wallet(ctx, at.walletId, venue);
    return { ctx, venue };
  }

  /** A wallet that may open risk on the venue: not paused, trading enabled, no flatten under way. */
  async #readyToTrade(ctx: TenantContext, walletId: string, venue: TradingVenue): Promise<VenueWallet> {
    const wallet = await this.#wallet(ctx, walletId, venue, true);
    await this.#requireTrading(ctx, walletId, venue);
    if ((await this.#latestFlatten(ctx, walletId, venue, this.#now()))?.status === 'open') {
      throw new FlattenInProgressError('This wallet is being flattened: wait until it is flat');
    }
    return wallet;
  }

  async #latestFlatten(ctx: TenantContext, walletId: string, venue: TradingVenue, since: Date) {
    return this.#deps.repository.latestFlatten(ctx, walletId, venue.venue, this.#deps.network, since);
  }

  async #position(venue: TradingVenue, account: string, market: string) {
    const overview = await this.#deps.gateway.account({ venue: venue.venue, network: this.#deps.network, account });
    const position = overview.positions.find((p) => p.asset === market);
    if (!position) throw new NotFoundError('There is no position on this market');
    return position;
  }

  async #wake(ctx: TenantContext, walletId: string): Promise<void> {
    // The engine finds the order on its own within seconds: a lost wake-up only delays it.
    await this.#deps.waker.wake({ tenantId: ctx.tenantId, walletId }).catch(() => undefined);
  }

  #later(ms: number): Date {
    return new Date(this.#now().getTime() + ms);
  }

  #checkValue(venue: TradingVenue, instrument: Instrument, ticket: Ticket): void {
    if (compareDecimals(ticket.notional, instrument.minNotional) < 0) {
      throw new InvalidOrderError(`An order must be worth at least ${instrument.minNotional} USDC`);
    }
    const cap = openingLimit(venue, MAX_ORDER_NOTIONAL);
    if (compareDecimals(ticket.notional, cap) > 0) {
      throw new PlatformLimitError(`An order may be worth at most ${cap} USDC for now`);
    }
  }

  async #readMarkets(venue: TradingVenue, fresh = false): Promise<ReadVenueMarketsResult> {
    const now = this.#now().getTime();
    const cached = this.#markets.get(venue.venue);
    if (!fresh && cached && now - cached.at < MARKETS_CACHE_MS) return cached.result;
    const result = await this.#deps.gateway.markets({ venue: venue.venue, network: this.#deps.network });
    this.#markets.set(venue.venue, { at: now, result });
    return result;
  }

  async #market(
    venue: TradingVenue,
    asset: string,
    fresh = false,
  ): Promise<{ instrument: Instrument; mark: DecimalString }> {
    const found = (await this.#readMarkets(venue, fresh)).markets.find((m) => m.asset === asset);
    if (!found) throw notTraded(venue);
    if (found.mark === null) throw new InvalidOrderError('This market has no price right now');
    return { instrument: instrumentOf(venue, found), mark: decimal(found.mark) };
  }

  /** The signer holds a trading key for the wallet: Enable trading was done. */
  async #requireTrading(ctx: TenantContext, walletId: string, venue: TradingVenue): Promise<void> {
    const address = await this.#deps.signer.venueTradingAddress({
      tenantId: ctx.tenantId,
      walletId,
      venue: venue.venue,
      network: this.#deps.network,
    });
    if (address === null) throw new TradingNotEnabledError(`Enable trading on ${venue.name} first`);
  }

  #wallet(ctx: TenantContext, walletId: string, venue: TradingVenue, unpaused = false): Promise<VenueWallet> {
    const options = unpaused ? { unpaused: { message: 'This wallet is paused: resume it to trade' } } : {};
    return venueWallet(this.#deps.agents, ctx, walletId, venue, options);
  }
}
