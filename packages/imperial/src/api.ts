import type { DecimalString } from '@defigents/core';
import { Recent, systemClock, type Clock } from '@defigents/providers';
import { z } from 'zod';
import { PROFILE_INDEX } from './addresses.ts';
import { Decimal, ImperialReader, NumberDecimal, Units, type ImperialReaderOptions } from './reader.ts';

/**
 * Imperial's public readings (ADR 0057): the markets, and an account's positions, orders, trades,
 * funding and deposits, which anyone may read by its address. Only its first sub-account counts, and
 * only what trades on Imperial's own venue: older rows name venues it left.
 */

/** The markets hardly change; the same answer, half a megabyte, also holds their prices. */
const MARKETS_FOR_MS = 10 * 60_000;
const PRICES_FOR_MS = 3000;
const OWN_VENUE = 'sunrise';
/** Imperial's word for a trailing stop. */
export const TRAILING_ORDER = 'ratchet';
const TRADES_PAGE = 50;
const MAX_PAGES = 4;
const PAST_ORDERS = 50;
const FUNDING_EVENTS = 200;
const BALANCE_EVENTS = 50;
/** The list of orders that rest keeps some that are over. */
const OVER: ReadonlySet<string> = new Set(['executed', 'filled', 'cancelled', 'failed']);

const seconds = z.number().int().positive();
const side = z.enum(['long', 'short']);

const Market = z.object({
  symbol: z.string().min(1),
  sizeDecimals: z.number().int().min(0).max(9),
  priceDecimals: z.number().int().min(0).max(9),
  maxLeverage: z.number().positive(),
  /** None on a market it does not follow right now. */
  markPrice: NumberDecimal.nullable(),
  /** Traded in the last day where Imperial takes its prices from, in dollars; none when not known. */
  dailyQuoteTokenVolume: NumberDecimal.nullable(),
  reduceOnly: z.boolean(),
});

/** Of one of the two isolated accounts of a market: `ZEC`, `HYPE#2`. Null for the cross account. */
const seat = z.string().nullish();
const mine = { profileIndex: z.number().int(), underwriter: z.string() };

const Position = z.object({
  ...mine,
  asset: z.string().min(1),
  side,
  sizeUsd: Decimal,
  collateralUsd: Decimal,
  entryPrice: Decimal,
  markPrice: Decimal,
  liquidationPrice: Decimal.nullable(),
  leverageX: Decimal,
  /** Owed (positive) or due (negative) since the last settlement. */
  accruedFundingUsd: Decimal.nullable(),
  openingSlot: z.number().int().positive(),
  sunriseMarginSeat: seat,
});

/** Units of 10^-9 that may come as a JSON number. */
const Loose = z.union([Units, z.number().int().nonnegative().transform(String)]);

const Order = z.object({
  ...mine,
  orderPda: z.string().min(32),
  marketMint: z.string().min(1),
  /** Of the position it opens or closes. */
  side,
  orderType: z.string(),
  action: z.enum(['increase', 'decrease']),
  sizeUsd: Units,
  collateralAmount: Units,
  triggerPrice: Units.nullish(),
  status: z.string(),
  createdAt: seconds,
  /** Of a trailing stop: the best price seen, and what it was asked. A shape never seen says nothing. */
  currentBestPriceUsd: Decimal.nullish().catch(null),
  orderData: z.object({ worst_price: Loose, ratchet_size: Loose }).nullish().catch(null),
});
const PastOrder = Order.extend({
  displayStatus: z.string(),
  statusReason: z.string().nullish(),
  statusReasonCode: z.string().nullish(),
  /** `triggered_unfilled`: a stop whose price came, and that closed nothing yet. */
  botState: z.string().nullish(),
  filledSizeUsd: Units.nullish(),
  /** In units of 10^-9. */
  avgFillPrice: Units.nullish(),
  executedAt: seconds.nullish(),
  /** Of a trailing stop, in units of 10^-9. */
  ratchet: z.object({ trailDistance: Units }).nullish(),
});

const Action = z.object({
  id: z.string().min(1),
  actionType: z.string(),
  status: z.string(),
  tx1Signature: z.string().nullable(),
  tx1Timestamp: seconds.nullable(),
  sizeDeltaTokens: Decimal.nullable(),
  /** The price it was done at, whatever the action. */
  entryPrice: Decimal.nullable(),
  platformFee: Decimal.nullable(),
  /** Before fees, and without its sign where `hasProfit` tells it. */
  pnlRealized: Decimal.nullable(),
  hasProfit: z.boolean().nullish(),
  orderType: z.string().nullable(),
  /** The resting order it filled; none for a market order. */
  orderPda: z.string().nullish(),
});
const Trade = z.object({
  ...mine,
  asset: z.string().min(1),
  side,
  lastActionAt: seconds,
  actions: z.array(Action),
});

const FundingEvent = z.object({
  id: z.string().min(1),
  underwriter: z.string(),
  symbol: z.string().min(1),
  side,
  /** Positive when it was paid. */
  amount: Units,
  positionSizeUsd: Units,
  rate: Units,
  rateScale: z.number().int().min(0).max(30),
  eventAt: seconds,
});
const BalanceEvent = z.object({
  profileIndex: z.number().int(),
  eventType: z.string(),
  marketMint: z.string(),
  amount: Units,
  eventAt: seconds,
});

export type RawMarket = z.infer<typeof Market>;
export type RawPosition = z.infer<typeof Position>;
export type RawOrder = z.infer<typeof Order>;
export type RawPastOrder = z.infer<typeof PastOrder>;
export type RawAction = z.infer<typeof Action>;
export type RawTrade = z.infer<typeof Trade>;
export type RawFunding = z.infer<typeof FundingEvent>;
export type RawBalanceEvent = z.infer<typeof BalanceEvent>;

export interface MarkedPrice {
  readonly symbol: string;
  readonly mark: DecimalString;
}

const isMine = (row: { readonly profileIndex: number; readonly underwriter: string }): boolean =>
  row.profileIndex === PROFILE_INDEX && row.underwriter === OWN_VENUE;

export interface ImperialApiOptions extends ImperialReaderOptions {
  readonly clock?: Clock | undefined;
}

export class ImperialApi {
  readonly #reader: ImperialReader;
  readonly #markets: Recent<readonly RawMarket[]>;
  readonly #prices: Recent<readonly RawMarket[]>;

  constructor(options: ImperialApiOptions) {
    const clock = options.clock ?? systemClock;
    this.#reader = new ImperialReader(options);
    this.#prices = new Recent(() => this.#readMarkets(), PRICES_FOR_MS, clock);
    this.#markets = new Recent(() => this.#prices.get(), MARKETS_FOR_MS, clock);
  }

  /** Every market, at most ten minutes old. */
  markets(): Promise<readonly RawMarket[]> {
    return this.#markets.get();
  }

  /** Every market's mark, at most three seconds old. */
  async marks(): Promise<readonly MarkedPrice[]> {
    return (await this.#prices.get()).flatMap(({ symbol, markPrice: mark }) =>
      mark === null ? [] : [{ symbol, mark }],
    );
  }

  #readMarkets(): Promise<readonly RawMarket[]> {
    return this.#reader.read({ path: '/armada/markets', schema: z.array(Market), what: 'markets' });
  }

  async positions(account: string): Promise<RawPosition[]> {
    const { dataList } = await this.#reader.read({
      path: '/positions',
      query: { walletAddress: account },
      schema: z.object({ dataList: z.array(Position) }),
      what: 'positions',
    });
    return dataList.filter(isMine);
  }

  /** The orders that rest: limits, take profits and stops, trailing ones too. */
  async openOrders(account: string): Promise<RawOrder[]> {
    const { passthroughOrders } = await this.#reader.read({
      path: '/orders',
      query: { walletAddress: account, includeTrailingStops: 'true' },
      schema: z.object({ passthroughOrders: z.array(Order) }),
      what: 'orders',
    });
    return passthroughOrders.filter((o) => isMine(o) && !OVER.has(o.status));
  }

  /** The last orders placed from a time on (seconds), over or not, newest first. */
  async pastOrders(account: string, from: number): Promise<RawPastOrder[]> {
    const { orders } = await this.#reader.read({
      path: '/order-history',
      query: { walletAddress: account, profileIndex: PROFILE_INDEX, limit: PAST_ORDERS, from },
      schema: z.object({ orders: z.array(PastOrder) }),
      what: 'order history',
    });
    return orders.filter(isMine);
  }

  /** One order by its address; null when Imperial does not know it. */
  order(address: string): Promise<RawPastOrder | null> {
    return this.#reader.find({
      path: `/order-history/${encodeURIComponent(address)}`,
      schema: PastOrder,
      what: 'order',
    });
  }

  /** The positions, open or over, that traded since a time (seconds), each with all its trades. */
  async trades(account: string, since: number): Promise<RawTrade[]> {
    const found: RawTrade[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const { dataList } = await this.#reader.read({
        path: '/trades',
        query: { walletAddress: account, limit: TRADES_PAGE, offset: page * TRADES_PAGE },
        schema: z.object({ dataList: z.array(Trade) }),
        what: 'trades',
      });
      found.push(...dataList);
      const last = dataList.at(-1);
      if (last === undefined || dataList.length < TRADES_PAGE || last.lastActionAt < since) break;
    }
    return found.filter((t) => isMine(t) && t.lastActionAt >= since);
  }

  /** Funding settled from a time on (seconds), newest first. */
  async funding(account: string, from: number): Promise<RawFunding[]> {
    const { events } = await this.#reader.read({
      path: '/funding-history',
      query: { walletAddress: account, profileIndex: PROFILE_INDEX, limit: FUNDING_EVENTS, from },
      schema: z.object({ events: z.array(FundingEvent) }),
      what: 'funding history',
    });
    return events.filter((e) => e.underwriter === OWN_VENUE);
  }

  /** USDC that came in or went out from a time on (seconds), newest first. */
  async balanceEvents(account: string, from: number): Promise<RawBalanceEvent[]> {
    const { events } = await this.#reader.read({
      path: '/deposit-history',
      query: { walletAddress: account, profileIndex: PROFILE_INDEX, limit: BALANCE_EVENTS, from },
      schema: z.object({ events: z.array(BalanceEvent) }),
      what: 'deposit history',
    });
    return events;
  }
}
