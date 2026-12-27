import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  IMPERIAL,
  negateDecimal,
  roundDecimal,
  subtractDecimals,
  VenueRefusedError,
  type ChainId,
  type DecimalString,
  type FundingPayment,
  type Instrument,
  type MarketTick,
  type OpenVenueOrder,
  type OrderToFind,
  type SignedVenueAction,
  type SubmitOutcome,
  type TrailView,
  type UnsignedVenueAction,
  type VenueAccountState,
  type VenueAdapter,
  type VenueCancelRequest,
  type VenueFillRecord,
  type VenueNetwork,
  type VenueOrderRequest,
  type VenueOrderView,
  type VenuePurpose,
} from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import { readAccount, sizeDecimalsOf } from './account.ts';
import {
  cancelActionsOf,
  IMPERIAL_FEATURES,
  ImperialAction,
  orderActionsOf,
  type ImperialClose,
  type ImperialEntry,
  type OrderAction,
} from './actions.ts';
import { TRAILING_ORDER, type ImperialApi, type RawFunding, type RawOrder } from './api.ts';
import type { ImperialChain } from './chain.ts';
import { closedPart, withAdded, type ClosedPart } from './closed-part.ts';
import type { ImperialExchange, SignIn } from './exchange.ts';
import { instrumentsOf, marketOf, marketOfAddress } from './markets.ts';
import { OrderLookup, SEND_WINDOW_MS } from './order-lookup.ts';
import { batchOutcomes, cancelOutcome, orderOutcome } from './outcomes.ts';
import {
  cancelBody,
  closeBody,
  entryBody,
  exitBody,
  trailingBody,
  type HeldPosition,
  type MarketNow,
  type OrderBody,
  type OrderPlace,
} from './requests.ts';
import { fillsOf, sideOf } from './trades.ts';
import { fromUnits, PRICE_PLACES, USD_PLACES } from './units.ts';

/**
 * Imperial as an order-book venue (ADR 0057): its perp markets, our orders for the signer to judge,
 * and sending what it allowed as Imperial's own requests, with a sign-in code instead of a signature.
 * It never signs.
 */

type ClosingAction = Extract<ImperialAction, { type: 'protect' | 'trail' | 'close' }>;

const ORDERS = '/mobile/orders';
const BATCH = '/mobile/orders/batch';
const CANCEL = '/mobile/orders/cancel';
const ZERO = decimal('0');
const SIZE_PLACES = 9;

export interface ImperialVenueOptions {
  readonly id: string;
  readonly api: ImperialApi;
  readonly chain: ImperialChain;
  readonly exchange: ImperialExchange;
  readonly clock?: Clock | undefined;
}

const secondsOf = (at: Date): number => Math.floor(at.getTime() / 1000);
const byTime = (a: { readonly at: Date }, b: { readonly at: Date }): number => a.at.getTime() - b.at.getTime();

/** Where a trailing stop is: a distance from the best price, never worse than its worst one. */
function trailOf(raw: RawOrder): TrailView | undefined {
  if (raw.orderType !== TRAILING_ORDER) return undefined;
  const { orderData, currentBestPriceUsd: best } = raw;
  if (!orderData || !best) return { level: null, best: null };
  const worst = fromUnits(orderData.worst_price, PRICE_PLACES);
  const distance = fromUnits(orderData.ratchet_size, PRICE_PLACES);
  const long = raw.side === 'long';
  const level = long ? subtractDecimals(best, distance) : addDecimals(best, distance);
  // It follows only once the best price is a distance past the worst one.
  const follows = long ? compareDecimals(level, worst) >= 0 : compareDecimals(level, worst) <= 0;
  return follows ? { level, best } : { level: null, best: null };
}

function openOrderOf(raw: RawOrder): OpenVenueOrder[] {
  const price = fromUnits(raw.triggerPrice ?? '0', PRICE_PLACES);
  const value = fromUnits(raw.sizeUsd, USD_PLACES);
  // An exit sent with an entry that has not filled is worth nothing yet: its entry tells of it.
  const size = divideDecimals(value, price, SIZE_PLACES) ?? ZERO;
  if (compareDecimals(size, ZERO) <= 0) return [];
  return [
    {
      venueOrderId: raw.orderPda,
      status: 'open',
      reason: null,
      market: marketOfAddress(raw.marketMint),
      side: sideOf(raw.side, raw.action === 'increase'),
      orderId: undefined,
      size,
      remaining: size,
      price,
      reduceOnly: raw.action === 'decrease',
      placedAt: new Date(raw.createdAt * 1000),
      trail: trailOf(raw),
    },
  ];
}

function fundingOf(raw: RawFunding, mark: DecimalString | undefined): FundingPayment {
  // Imperial gives the size in dollars: the coins are worked out at today's price.
  const value = fromUnits(raw.positionSizeUsd, USD_PLACES);
  const coins = mark === undefined ? ZERO : roundDecimal(divideDecimals(value, mark, SIZE_PLACES) ?? ZERO, SIZE_PLACES);
  return {
    market: marketOf(raw.symbol),
    at: new Date(raw.eventAt * 1000),
    amount: negateDecimal(fromUnits(raw.amount, USD_PLACES)),
    rate: fromUnits(raw.rate, raw.rateScale),
    size: raw.side === 'long' ? coins : negateDecimal(coins),
  };
}

export class ImperialVenue implements VenueAdapter {
  readonly id: string;
  readonly venue: ChainId = IMPERIAL;
  readonly network: VenueNetwork = 'mainnet';
  readonly features = IMPERIAL_FEATURES;
  readonly #api: ImperialApi;
  readonly #chain: ImperialChain;
  readonly #exchange: ImperialExchange;
  readonly #clock: Clock;
  readonly #lookup: OrderLookup;

  constructor(options: ImperialVenueOptions) {
    this.id = options.id;
    this.#api = options.api;
    this.#chain = options.chain;
    this.#exchange = options.exchange;
    this.#clock = options.clock ?? systemClock;
    this.#lookup = new OrderLookup(options.api, this.#clock);
  }

  async instruments(): Promise<readonly Instrument[]> {
    return instrumentsOf(await this.#api.markets());
  }

  #unsigned(purpose: VenuePurpose, { action, orderIds }: OrderAction, now: Date): UnsignedVenueAction {
    return {
      venue: this.venue,
      network: this.network,
      purpose,
      key: 'trading',
      action,
      orderIds,
      expiresAt: new Date(now.getTime() + SEND_WINDOW_MS),
    };
  }

  orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[] {
    return orderActionsOf(orders).map((a) => this.#unsigned('venue-order', a, now));
  }

  cancelActions(cancels: readonly VenueCancelRequest[], now: Date): readonly UnsignedVenueAction[] {
    return cancelActionsOf(cancels).map((a) => this.#unsigned('venue-cancel', a, now));
  }

  /** None: the leverage goes with each order that opens (`VenueOrderRequest.leverage`). */
  leverageActions(): Promise<readonly UnsignedVenueAction[]> {
    return Promise.resolve([]);
  }

  async submit(account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    const action = ImperialAction.parse(signed.action);
    const { nonce, signature, signer: tradingKey, expiresAfter } = signed;
    const signIn: SignIn = { tradingKey, nonce, signature };
    const send = (path: string, body: OrderBody): Promise<unknown> => {
      // Imperial does not know when our permission ends.
      if (expiresAfter === null || this.#clock.now() > expiresAfter) {
        throw new VenueRefusedError('rejected', 'the order took too long to leave: nothing was sent');
      }
      return this.#exchange.send(account, path, body, signIn);
    };
    const { service } = this.#exchange;
    const place: OrderPlace = { wallet: account, symbol: action.symbol };
    if (action.type === 'cancel')
      return [cancelOutcome(service, await send(CANCEL, cancelBody(account, action.order)))];
    if (action.type !== 'open') {
      return [orderOutcome(service, await send(ORDERS, await this.#closing(place, action)))];
    }
    const now = await this.#reading(() => this.#marketNow(place.symbol));
    const entry = entryBody(place, action.entry, now);
    if (action.exits.length === 0) return [orderOutcome(service, await send(ORDERS, entry))];
    const added = await this.#added(place, action.entry, now);
    const closeOrders = action.exits.map((exit) => exitBody(place, exit, { added }));
    return batchOutcomes(service, await send(BATCH, { entry, closeOrders }));
  }

  async #closing(place: OrderPlace, action: ClosingAction): Promise<OrderBody> {
    switch (action.type) {
      case 'protect':
        return exitBody(place, action.exit, { held: (await this.#held(place, action.exit)).held });
      case 'trail': {
        const { held, now } = await this.#held(place, action.trailing);
        return trailingBody(place, action.trailing, now, held);
      }
      case 'close': {
        const { held, now } = await this.#held(place, action.close);
        return closeBody(place, action.close, now, held);
      }
    }
  }

  /** What the exits of an entry close where it adds to a position; undefined where it opens one. */
  async #added(
    { wallet, symbol }: OrderPlace,
    { kind, side, size, price }: ImperialEntry,
    { mark, sizeDecimals }: MarketNow,
  ): Promise<ClosedPart | undefined> {
    const positions = await this.#reading(() => this.#api.positions(wallet));
    const held = positions.find((p) => p.asset === symbol && sideOf(p.side, true) === side);
    if (held === undefined) return undefined;
    const joined = withAdded(held, { size, price: kind === 'limit' ? price : mark }, sizeDecimals);
    return closedPart(joined, size, sizeDecimals);
  }

  /** The position an order closes, and how much of it: never more coins than were allowed to be sold. */
  async #held(
    place: OrderPlace,
    order: Pick<ImperialClose, 'side' | 'size'>,
  ): Promise<{ readonly held: HeldPosition; readonly now: MarketNow }> {
    const { positions, now } = await this.#reading(async () => ({
      positions: await this.#api.positions(place.wallet),
      now: await this.#marketNow(place.symbol),
    }));
    const mine = positions.filter((p) => p.asset === place.symbol && sideOf(p.side, false) === order.side);
    const [position, ...others] = mine;
    if (position === undefined) throw new VenueRefusedError('rejected', 'there is no such position to close');
    if (others.length > 0) {
      throw new VenueRefusedError('rejected', 'there are two such positions: close one on Imperial first');
    }
    return { held: { position, part: closedPart(position, order.size, now.sizeDecimals) }, now };
  }

  async #marketNow(symbol: string): Promise<MarketNow> {
    const [decimalsOf, marks] = await Promise.all([sizeDecimalsOf(this.#api), this.#api.marks()]);
    const mark = marks.find((m) => m.symbol === symbol)?.mark;
    if (mark === undefined || compareDecimals(mark, ZERO) <= 0) {
      throw new VenueRefusedError('rejected', `Imperial gives no price for ${symbol} right now`);
    }
    return { mark, sizeDecimals: decimalsOf(symbol) };
  }

  /** What is read before an order leaves: when it cannot be, nothing was sent, and that is certain. */
  async #reading<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof VenueRefusedError) throw error;
      throw new VenueRefusedError('rate-limited', 'Imperial cannot be read: nothing was sent, try again in a minute', {
        cause: error,
      });
    }
  }

  findOrder(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    return this.#lookup.find(account, order);
  }

  async openOrders(account: string): Promise<readonly OpenVenueOrder[]> {
    return (await this.#api.openOrders(account)).flatMap(openOrderOf);
  }

  async fills(account: string, since: Date): Promise<readonly VenueFillRecord[]> {
    return fillsOf(await this.#api.trades(account, secondsOf(since))).filter((f) => f.at >= since);
  }

  async funding(account: string, since: Date): Promise<readonly FundingPayment[]> {
    const events = await this.#api.funding(account, secondsOf(since));
    if (events.length === 0) return [];
    const marks = new Map((await this.#api.marks()).map((m) => [m.symbol, m.mark]));
    return events
      .map((e) => fundingOf(e, marks.get(e.symbol)))
      .filter((p) => p.at >= since)
      .sort(byTime);
  }

  async marks(): Promise<readonly MarketTick[]> {
    const marks = await this.#api.marks();
    const at = new Date(this.#clock.now());
    return marks.flatMap(({ symbol, mark }): MarketTick[] =>
      compareDecimals(mark, ZERO) > 0 ? [{ market: marketOf(symbol), kind: 'mark', price: mark, at }] : [],
    );
  }

  async account(account: string): Promise<VenueAccountState> {
    const { cash, equity, positions } = await readAccount(this.#api, this.#chain, account);
    return {
      equity,
      withdrawable: cash,
      positions: positions.map(({ market, side, size, entryPrice, liquidationPrice, leverage }) => ({
        market,
        size: side === 'long' ? size : negateDecimal(size),
        entryPrice,
        liquidationPrice,
        leverage,
      })),
    };
  }
}
