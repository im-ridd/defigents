import {
  ARCH,
  decimal,
  formatUnits,
  type ChainId,
  type DecimalString,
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
  type VenuePurpose,
} from '@defigents/core';
import { ARCH_FEATURES, cancelActionsOf, orderActionsOf, type OrderAction } from './actions.ts';
import type { ArchExchange } from './exchange.ts';
import { instrumentsOf, marketOf, marksOf, type ArchMarkets } from './markets.ts';
import { withdrawableOf } from './money.ts';
import { OrderLookup } from './order-lookup.ts';
import { fillsOf, openOrdersOf, PastBook } from './orders.ts';
import { positionOf } from './positions.ts';
import { sentIdsOf, type ArchOrders } from './sending.ts';
import { coinsOf, usd } from './units.ts';

/** An order Arch does not know this long after it was signed never got there: the send waits 25 seconds. */
const ARRIVES_WITHIN_MS = 60_000;
const ZERO = decimal('0');
const NO_MONEY: VenueAccountState = { equity: ZERO, withdrawable: ZERO, positions: [] };
const RATE_DECIMALS = 9;

export interface ArchVenueOptions {
  /** Adapter id, e.g. `arch-venue`. */
  readonly id: string;
  readonly exchange: ArchExchange;
  readonly markets: ArchMarkets;
  readonly orders: ArchOrders;
}

/** Billionths, positive when longs pay. */
const rateOf = (raw: bigint): DecimalString => decimal(formatUnits({ raw, decimals: RATE_DECIMALS }));
const byTime = (a: { readonly at: Date }, b: { readonly at: Date }): number => a.at.getTime() - b.at.getTime();

/**
 * Arch as an order-book venue (ADR 0060, Agents 9-6b): its perp markets, the actions for the signer,
 * sending what it signed and reading back orders, trades, funding and the account. It never signs.
 */
export class ArchVenue implements VenueAdapter {
  readonly id: string;
  readonly venue: ChainId = ARCH;
  readonly network: VenueNetwork = 'mainnet';
  readonly features = ARCH_FEATURES;
  readonly #exchange: ArchExchange;
  readonly #markets: ArchMarkets;
  readonly #orders: ArchOrders;
  readonly #lookup: OrderLookup;

  constructor(options: ArchVenueOptions) {
    this.id = options.id;
    this.#exchange = options.exchange;
    this.#markets = options.markets;
    this.#orders = options.orders;
    this.#lookup = new OrderLookup(options.exchange, options.markets);
  }

  async instruments(): Promise<readonly Instrument[]> {
    return instrumentsOf(await this.#markets.read());
  }

  async marks(): Promise<readonly MarketTick[]> {
    return marksOf(await this.#markets.read());
  }

  /** An order has its own expiry inside: what is signed carries none next to it. */
  #unsigned(purpose: VenuePurpose, { action, orderIds }: OrderAction, now: Date): UnsignedVenueAction {
    const { venue, network } = this;
    const arrivesBy = new Date(now.getTime() + ARRIVES_WITHIN_MS);
    return { venue, network, purpose, key: 'trading', action, orderIds, expiresAt: null, arrivesBy };
  }

  orderActions(orders: readonly VenueOrderRequest[], now: Date): readonly UnsignedVenueAction[] {
    return orderActionsOf(orders, now).map((a) => this.#unsigned('venue-order', a, now));
  }

  cancelActions(cancels: readonly VenueCancelRequest[], now: Date): readonly UnsignedVenueAction[] {
    return cancelActionsOf(cancels).map((a) => this.#unsigned('venue-cancel', a, now));
  }

  /** An isolated position takes its leverage from the margin each order brings: there is nothing to set. */
  leverageActions(): Promise<readonly UnsignedVenueAction[]> {
    return Promise.resolve([]);
  }

  sentAs(signed: SignedVenueAction): readonly string[] {
    return sentIdsOf(signed);
  }

  submit(_account: string, signed: SignedVenueAction): Promise<readonly SubmitOutcome[]> {
    return this.#orders.submit(signed);
  }

  findOrder(account: string, order: OrderToFind): Promise<VenueOrderView | null> {
    return this.#lookup.find(account, order);
  }

  async openOrders(account: string): Promise<readonly OpenVenueOrder[]> {
    const [trading, book] = await Promise.all([this.#exchange.account(account), this.#markets.book()]);
    return openOrdersOf(trading?.orders ?? [], book);
  }

  async fills(account: string, since: Date): Promise<readonly VenueFillRecord[]> {
    const fills = await this.#exchange.fills(account);
    const recent = fills.filter((f) => f.time_ms >= since.getTime());
    if (recent.length === 0) return [];
    // Read after the trades: the order of each of them is there.
    const [past, book] = await Promise.all([this.#exchange.pastOrders(account), this.#markets.book()]);
    return fillsOf(recent, new PastBook(past, fills), book).sort(byTime);
  }

  async funding(account: string, since: Date): Promise<readonly FundingPayment[]> {
    const [payments, book] = await Promise.all([this.#exchange.funding(account), this.#markets.book()]);
    return payments
      .filter((p) => p.at_ms >= since.getTime())
      .flatMap((p): FundingPayment[] => {
        const market = book.get(p.market);
        if (market === undefined) return [];
        return [
          {
            market: marketOf(market.symbol),
            at: new Date(p.at_ms),
            amount: usd(p.amount),
            rate: rateOf(p.rate_ppb),
            size: coinsOf(p.lots, market.lots_per_unit),
          },
        ];
      })
      .sort(byTime);
  }

  async account(account: string): Promise<VenueAccountState> {
    const trading = await this.#exchange.account(account);
    if (trading === null) return NO_MONEY;
    const held = trading.positions.filter((p) => p.size !== 0n);
    const book = held.length === 0 ? new Map() : await this.#markets.book();
    return {
      equity: usd(trading.equity),
      withdrawable: usd(withdrawableOf(trading)),
      positions: held.map((raw) => {
        const { market, size, entryPrice, liquidationPrice, leverage } = positionOf(raw, book);
        return { market, size, entryPrice, liquidationPrice, leverage };
      }),
    };
  }
}
