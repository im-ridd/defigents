import {
  compareDecimals,
  decimal,
  negateDecimal,
  PACIFICA,
  perpAssetId,
  VenueRefusedError,
  addDecimals,
  subtractDecimals,
  type AssetId,
  type ChainId,
  type FillKind,
  type FundingPayment,
  type Instrument,
  type MarketTick,
  type OpenVenueOrder,
  type OrderToFind,
  type SignedVenueAction,
  type SubmitOutcome,
  type UnsignedVenueAction,
  type VenueAccountState,
  type VenueAdapter,
  type VenueCancelRequest,
  type VenueFillRecord,
  type VenueNetwork,
  type VenueOrderRequest,
  type VenueOrderView,
  type VenuePositionRecord,
  type VenuePurpose,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type ProviderFailureKind } from '@defigents/providers';
import { z } from 'zod';
import {
  cancelActionsOf,
  orderActionsOf,
  PACIFICA_FEATURES,
  unsupported,
  type OrderAction,
  type PacificaAction,
} from './actions.ts';
import { liquidationPriceOf, type PacificaApi, type RawMarket, type RawPosition } from './api.ts';
import type { PacificaExchange } from './exchange.ts';
import { FillPacer } from './fill-pacer.ts';
import { instrumentsOf } from './markets.ts';
import { OrderLookup } from './order-lookup.ts';
import type { PacificaOrdersApi, RawFunding, RawOpenOrder, RawTrade } from './orders-api.ts';

/**
 * Pacifica as an order-book venue (ADR 0042 and 0051, Agents 8-4): its perp markets, the actions for
 * the signer, sending what it signed and reading back orders, trades, funding and the account. It
 * never signs.
 */

/** A signed action is refused after this: a send without an answer is settled within it. */
const SEND_WINDOW_MS = 20_000;
/** The markets' highest leverage hardly changes: read again after this. */
const MARKETS_FOR_MS = 10 * 60_000;
const ZERO = decimal('0');
const NO_MONEY: VenueAccountState = { equity: ZERO, withdrawable: ZERO, positions: [] };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export interface PacificaVenueOptions {
  /** Adapter id, e.g. `pacifica-venue-mainnet`. */
  readonly id: string;
  readonly network: VenueNetwork;
  /** All made for the same network. */
  readonly api: PacificaApi;
  readonly orders: PacificaOrdersApi;
  readonly exchange: PacificaExchange;
  readonly clock?: Clock | undefined;
}

const marketOf = (symbol: string): AssetId => perpAssetId(PACIFICA, symbol);
/** Only perp markets are ours to read: the venue writes spot pairs with a dash (`SOL-USDC`). */
const isPerp = (row: { readonly symbol: string }): boolean => !row.symbol.includes('-');
const clientId = (raw: string | null | undefined): string | undefined =>
  raw && UUID.test(raw) ? raw.toLowerCase() : undefined;

/** Our action again, as the signer signed it. */
const Signed = z.object({ type: z.string().min(1), data: z.record(z.string(), z.unknown()) });
const Placed = z.object({ order_id: z.number().int().positive() });
/** Operations that answer with the id of the order they placed. */
const PLACES_ONE: ReadonlySet<string> = new Set(['create_order', 'create_stop_order']);

/** The answer for each order of an accepted action: exits get their id later, with the open orders. */
function outcomesOf(type: string, answer: unknown, orders: number): SubmitOutcome[] {
  if (type === 'set_position_tpsl') return [{ status: 'waiting' }];
  if (!PLACES_ONE.has(type)) return [{ status: 'done' }];
  const placed = Placed.safeParse(answer);
  const first: SubmitOutcome = placed.success
    ? { status: 'open', venueOrderId: String(placed.data.order_id) }
    : { status: 'waiting' };
  return [first, ...Array.from({ length: orders - 1 }, (): SubmitOutcome => ({ status: 'waiting' }))];
}

/** Turned away before it was read, or never sent: nothing to look up. */
const NOT_TAKEN: ReadonlySet<ProviderFailureKind> = new Set(['rate-limited', 'circuit-open', 'quota-exhausted']);
const NO_MARGIN = /insufficient|not enough/iu;

/** A send that failed: a refusal where nothing was placed, else the error as it is (nobody knows). */
function sendError(error: unknown): unknown {
  if (error instanceof ProviderError && NOT_TAKEN.has(error.kind)) {
    return new VenueRefusedError('rate-limited', 'Pacifica takes no orders right now: try again in a minute', {
      cause: error,
    });
  }
  if (error instanceof VenueRefusedError && NO_MARGIN.test(error.message)) {
    return new VenueRefusedError('insufficient-margin', error.message, { cause: error });
  }
  return error;
}

function openOrderOf(raw: RawOpenOrder): OpenVenueOrder {
  return {
    venueOrderId: String(raw.order_id),
    status: 'open',
    reason: null,
    market: marketOf(raw.symbol),
    side: raw.side === 'bid' ? 'buy' : 'sell',
    orderId: clientId(raw.client_order_id),
    size: raw.initial_amount,
    remaining: subtractDecimals(raw.initial_amount, raw.filled_amount),
    // A stop that becomes a market order has no price: the one that counts is its trigger.
    price: raw.stop_price && compareDecimals(raw.price, ZERO) === 0 ? raw.stop_price : raw.price,
    reduceOnly: raw.reduce_only,
    placedAt: new Date(raw.created_at),
  };
}

function fillKind(cause: string): FillKind {
  if (cause.includes('liquidation')) return 'liquidation';
  return cause === 'settlement' ? 'adl' : 'trade';
}

function fillOf(raw: RawTrade): VenueFillRecord {
  const buys = raw.side === 'open_long' || raw.side === 'close_short';
  return {
    id: String(raw.history_id),
    market: marketOf(raw.symbol),
    side: buys ? 'buy' : 'sell',
    size: raw.amount,
    price: raw.price,
    fee: raw.fee,
    at: new Date(raw.created_at),
    orderId: clientId(raw.client_order_id),
    venueOrderId: String(raw.order_id),
    kind: fillKind(raw.cause),
    // The venue gives the profit with the fee taken away: ours is before fees, as on Hyperliquid.
    closedPnl: addDecimals(raw.pnl, raw.fee),
  };
}

function fundingOf(raw: RawFunding): FundingPayment {
  return {
    market: marketOf(raw.symbol),
    at: new Date(raw.created_at),
    amount: raw.payout,
    rate: raw.rate,
    size: raw.side === 'bid' ? raw.amount : negateDecimal(raw.amount),
  };
}

const byTime = (a: { readonly at: Date }, b: { readonly at: Date }): number => a.at.getTime() - b.at.getTime();

export class PacificaVenue implements VenueAdapter {
  readonly id: string;
  readonly venue: ChainId = PACIFICA;
  readonly network: VenueNetwork;
  readonly features = PACIFICA_FEATURES;
  readonly #api: PacificaApi;
  readonly #orders: PacificaOrdersApi;
  readonly #exchange: PacificaExchange;
  readonly #clock: Clock;
  readonly #lookup: OrderLookup;
  readonly #fills = new FillPacer();
  #markets: { readonly at: number; readonly list: readonly RawMarket[] } | undefined;

  constructor(options: PacificaVenueOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
    this.#orders = options.orders;
    this.#exchange = options.exchange;
    this.#clock = options.clock ?? systemClock;
    this.#lookup = new OrderLookup(options.orders, this.#clock);
  }

  async instruments(): Promise<readonly Instrument[]> {
    const [markets, prices] = await Promise.all([this.#readMarkets(), this.#api.prices()]);
    return instrumentsOf(markets, prices);
  }

  async #readMarkets(): Promise<readonly RawMarket[]> {
    const at = this.#clock.now();
    const list = await this.#api.markets();
    this.#markets = { at, list };
    return list;
  }

  /** The highest leverage of each market, which is also the one an account has until it chooses. */
  async #highestLeverages(): Promise<ReadonlyMap<string, number>> {
    const known = this.#markets;
    const fresh = known !== undefined && this.#clock.now() - known.at < MARKETS_FOR_MS;
    const list = fresh ? known.list : await this.#readMarkets();
    return new Map(list.map((m) => [m.symbol, m.max_leverage]));
  }

  #unsigned(purpose: VenuePurpose, { action, orderIds }: OrderAction, now: Date): UnsignedVenueAction {
    const { type, data } = action;
    return {
      venue: this.venue,
      network: this.network,
      purpose,
      key: 'trading',
      action: { type, data },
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

  /**
   * The margin mode first, then the leverage, each only where it differs from the account's: the
   * venue refuses both on an open position, but for a higher leverage.
   */
  async leverageActions(
    account: string,
    market: { readonly instrument: Instrument; readonly leverage: number; readonly cross: boolean },
    now: Date,
  ): Promise<readonly UnsignedVenueAction[]> {
    const { instrument, leverage, cross } = market;
    const { symbol, maxLeverage } = instrument;
    if (!Number.isInteger(leverage) || leverage < 1 || leverage > maxLeverage) {
      throw unsupported(`leverage ${leverage} is not allowed on ${symbol}`);
    }
    const set = (await this.#api.settings(account)).get(symbol);
    const actions: PacificaAction[] = [];
    if ((set?.isolated ?? false) === cross) {
      actions.push({ type: 'update_margin_mode', data: { symbol, is_isolated: !cross } });
    }
    if ((set?.leverage ?? maxLeverage) !== leverage) {
      actions.push({ type: 'update_leverage', data: { symbol, leverage } });
    }
    return actions.map((action) => this.#unsigned('venue-order', { action, orderIds: [] }, now));
  }

  async submit(account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    const { type, data } = Signed.parse(signed.action);
    const { nonce, expiresAfter, signature, signer } = signed;
    if (expiresAfter === null) throw unsupported('Pacifica takes no action without an expiry');
    let answer: unknown;
    try {
      answer = await this.#exchange.submit({
        account,
        agentWallet: signer,
        type,
        data,
        timestamp: nonce,
        expiryWindow: expiresAfter - nonce,
        signature,
      });
    } catch (error) {
      throw sendError(error);
    }
    return outcomesOf(type, answer, signed.unsigned.orderIds.length);
  }

  findOrder(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    return this.#lookup.find(account, order);
  }

  async openOrders(account: string): Promise<readonly OpenVenueOrder[]> {
    return (await this.#orders.open(account)).filter(isPerp).map(openOrderOf);
  }

  /** None, without asking, while the account shows that nothing traded since the last reading. */
  async fills(account: string, since: Date): Promise<readonly VenueFillRecord[]> {
    const now = this.#clock.now();
    if (!this.#fills.isDue(account, now)) return [];
    const trades = await this.#orders.trades(account, since.getTime());
    this.#fills.read(account, now);
    return trades.filter(isPerp).map(fillOf).sort(byTime);
  }

  async funding(account: string, since: Date): Promise<readonly FundingPayment[]> {
    return (await this.#orders.funding(account, since.getTime())).filter(isPerp).map(fundingOf).sort(byTime);
  }

  async marks(): Promise<readonly MarketTick[]> {
    const prices = await this.#api.prices();
    return prices
      .filter(isPerp)
      .flatMap((p): MarketTick[] =>
        compareDecimals(p.mark, ZERO) > 0
          ? [{ market: marketOf(p.symbol), kind: 'mark', price: p.mark, at: new Date(p.timestamp) }]
          : [],
      );
  }

  async account(account: string): Promise<VenueAccountState> {
    const now = this.#clock.now();
    const found = await this.#api.account(account);
    if (found === null) return NO_MONEY;
    const held = found.positions_count === 0 ? [] : await this.#api.positions(account);
    this.#fills.saw(account, found, held, now);
    return {
      equity: found.account_equity,
      withdrawable: found.available_to_withdraw,
      positions: await this.#positions(account, held.filter(isPerp)),
    };
  }

  async #positions(account: string, held: readonly RawPosition[]): Promise<VenuePositionRecord[]> {
    if (held.length === 0) return [];
    const [settings, highest] = await Promise.all([this.#api.settings(account), this.#highestLeverages()]);
    return held.map((p) => ({
      market: marketOf(p.symbol),
      size: p.side === 'bid' ? p.amount : negateDecimal(p.amount),
      entryPrice: p.entry_price,
      liquidationPrice: liquidationPriceOf(p),
      leverage: settings.get(p.symbol)?.leverage ?? highest.get(p.symbol) ?? 1,
    }));
  }
}
