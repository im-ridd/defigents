import { z } from 'zod';
import { venueWalletParams, venueNetwork } from './agents.ts';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * Manual trading on a venue (Agents 3-6b, ADR 0042, 0049): the markets to choose from, orders placed
 * with the passkey (each with its one-time mandate), cancels and closes (no passkey: they reduce
 * risk), and the orders the engine is carrying out.
 */

const positiveDecimal = z.string().regex(/^\d{1,18}(?:\.\d{1,18})?$/);

/** How the venue writes prices: a fixed tick, or significant figures with at most so many decimals. */
export const venuePriceRule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tick'), tick: decimalString }),
  z.object({ kind: z.literal('significant'), figures: z.number().int(), maxDecimals: z.number().int() }),
]);
export type VenuePriceRule = z.infer<typeof venuePriceRule>;

export const venueMarketView = z.object({
  /** `venue:hyperliquid/perp:BTC`. */
  market: z.string(),
  symbol: z.string(),
  /** Sizes are multiples of this. */
  lot: decimalString,
  price: venuePriceRule,
  /** Smallest order value, in USDC. */
  minNotional: decimalString,
  maxLeverage: z.number().int(),
  /** Why no new position is opened there from here; null where it is. Open ones can always be closed. */
  closeOnly: z.string().nullable(),
  /** The venue's mark now; null when it gives none. */
  mark: decimalString.nullable(),
});
export type VenueMarketView = z.infer<typeof venueMarketView>;

export const venueMarketsResponse = z.object({
  venue: z.string(),
  network: venueNetwork,
  markets: z.array(venueMarketView),
  /** What a manual order may be worth at most, and the leverage it may ask (the platform's caps). */
  maxOrderNotional: decimalString,
  maxLeverage: z.number().int(),
  /** How far from the mark a market order may fill, in basis points. */
  slippageBps: z.number().int(),
});
export type VenueMarketsResponse = z.infer<typeof venueMarketsResponse>;

/** The chart of the trade ticket (Agents 3-10c): a day in 15-minute candles, a week in hours, a month in 4 hours. */
export const venueCandlesRange = z.enum(['1d', '1w', '1m']);
export type VenueCandlesRange = z.infer<typeof venueCandlesRange>;

export const venueCandlesQuery = z.object({ market: z.string().min(3).max(200), range: venueCandlesRange });
export type VenueCandlesQuery = z.infer<typeof venueCandlesQuery>;

export const venueCandleView = z.object({
  /** Start of the candle. */
  ts: isoDate,
  open: decimalString,
  high: decimalString,
  low: decimalString,
  close: decimalString,
});
export type VenueCandleView = z.infer<typeof venueCandleView>;

export const venueCandlesResponse = z.object({
  market: z.string(),
  range: venueCandlesRange,
  /** Oldest first, in USDC. */
  candles: z.array(venueCandleView),
});
export type VenueCandlesResponse = z.infer<typeof venueCandlesResponse>;

/** A take profit or a stop for a share of the position, in whole percent; the shares add up to 100 at most. */
export const exitStep = z.object({ price: positiveDecimal, percent: z.number().int().min(1).max(100) });
export type ExitStepBody = z.infer<typeof exitStep>;

/** A trailing stop's distance: basis points of the best price (100 = 1%), or USDC. */
export const trailingBody = z.discriminatedUnion('unit', [
  z.object({
    unit: z.literal('bps'),
    value: z.number().int().min(10).max(5000),
    activationPrice: positiveDecimal.optional(),
  }),
  z.object({ unit: z.literal('price'), value: positiveDecimal, activationPrice: positiveDecimal.optional() }),
]);
export type TrailingBody = z.infer<typeof trailingBody>;

/** The exits of an order or of an open position (Agents 3-7a). */
const exitFields = {
  takeProfits: z.array(exitStep).min(1).max(4).optional(),
  stopLosses: z.array(exitStep).min(1).max(4).optional(),
  /** Kept by the engine: the stop follows the best price. */
  trailing: trailingBody.optional(),
  /** Kept by the engine: the stop goes to the entry once the position gains this much (basis points). */
  breakevenAfterBps: z.number().int().min(11).max(5000).optional(),
  /** Kept by the engine: the position closes at this time. */
  closeAt: isoDate.optional(),
};

const market = z.string().min(3).max(200);

/** A new order: an entry, with its exits. Strict: an exit under a name nobody reads would be lost in silence. */
export const placeOrderBody = z
  .strictObject({
    market,
    side: z.enum(['buy', 'sell']),
    /** Coins of the market (BTC for the BTC perp), rounded down to the lot. */
    size: positiveDecimal,
    type: z.enum(['market', 'limit']),
    /** Required for a limit order. */
    price: positiveDecimal.optional(),
    postOnly: z.boolean().default(false),
    leverage: z.number().int().min(1).max(20),
    ...exitFields,
  })
  .refine((body) => body.type === 'market' || body.price !== undefined, {
    message: 'A limit order needs a price',
    path: ['price'],
  });
export type PlaceOrderBody = z.infer<typeof placeOrderBody>;

export const closePositionBody = z.strictObject({
  market,
  /** The share of the position to close, whole percent; all of it by default. */
  percent: z.number().int().min(1).max(100).default(100),
  /** Closes at this price or better, whenever it comes; at the market without it. */
  price: positiveDecimal.optional(),
});
export type ClosePositionBody = z.infer<typeof closePositionBody>;

/** Exits added to a position already open. */
export const protectPositionBody = z.strictObject({ market, ...exitFields });
export type ProtectPositionBody = z.infer<typeof protectPositionBody>;

/** Another price for an order that waits: a limit, a take profit or a stop (Agents 8-4d). */
export const moveOrderBody = z.strictObject({ price: positiveDecimal });
export type MoveOrderBody = z.infer<typeof moveOrderBody>;

export const tradeOrderParams = venueWalletParams.extend({ orderId: uuid });

export const tradeOrderStatus = z.enum([
  'pending',
  'submitted',
  'open',
  'partially_filled',
  'filled',
  'cancelled',
  'rejected',
  'expired',
  'unknown',
]);
export type TradeOrderStatus = z.infer<typeof tradeOrderStatus>;

export const tradeOrderView = z.object({
  id: uuid,
  market: z.string(),
  side: z.enum(['buy', 'sell']),
  size: decimalString,
  filled: decimalString,
  type: z.enum(['market', 'limit', 'take-profit', 'stop', 'trailing', 'breakeven', 'time-exit']),
  /** The limit, or the worst price a market or trigger order accepts; null for the exits the engine keeps. */
  price: decimalString.nullable(),
  triggerPrice: decimalString.nullable(),
  postOnly: z.boolean(),
  reduceOnly: z.boolean(),
  leverage: z.number().int().nullable(),
  /** The entry a take profit or stop goes with. */
  parentId: uuid.nullable(),
  /** The entry this waits for, or the exit the engine placed this stop or close for. */
  managedBy: uuid.nullable(),
  /** The order this one takes the place of, at another price. */
  replaces: uuid.nullable(),
  /** `bps` (100 = 1%) or USDC, with the price that starts it. */
  trailing: z
    .object({ unit: z.enum(['bps', 'price']), value: z.string(), activationPrice: decimalString.nullable() })
    .nullable(),
  breakevenAfterBps: z.number().int().nullable(),
  closeAt: isoDate.nullable(),
  /** Where the stop of this exit is now: as the venue says, for a trailing stop it moves by itself (ADR 0058). */
  currentStop: decimalString.nullable(),
  status: tradeOrderStatus,
  reason: z.string().nullable(),
  cancelRequested: z.boolean(),
  /** Who asked for it: the user, a flatten, the liquidation guard (3-7b) or a live bot (4-7). */
  origin: z.enum(['user', 'flatten', 'guard', 'bot']),
  /** From the send to the venue's answer, in milliseconds. */
  sendMs: z.number().int().nullable(),
  /** For a stop or close the engine placed: from seeing the condition to the send. */
  triggerMs: z.number().int().nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type TradeOrderView = z.infer<typeof tradeOrderView>;

/** A flatten of the wallet (3-7b): every order cancelled, every position closed at the market. */
export const flattenView = z.object({
  id: uuid,
  /** `wallet` from its page, `all` from Flatten all. */
  scope: z.enum(['wallet', 'all']),
  status: z.enum(['open', 'done', 'failed']),
  /** Positions found to close, and closing orders placed. */
  positions: z.number().int(),
  closes: z.number().int(),
  reason: z.string().nullable(),
  requestedAt: isoDate,
  finishedAt: isoDate.nullable(),
});
export type FlattenView = z.infer<typeof flattenView>;

export const tradeOrdersResponse = z.object({
  orders: z.array(tradeOrderView),
  /** The flatten under way, or the last one if it ended within the hour. */
  flatten: flattenView.nullable(),
});
export type TradeOrdersResponse = z.infer<typeof tradeOrdersResponse>;

export const placedOrderResponse = z.object({ orders: z.array(tradeOrderView) });
export type PlacedOrderResponse = z.infer<typeof placedOrderResponse>;

export const flattenResponse = z.object({ flatten: flattenView });
export type FlattenResponse = z.infer<typeof flattenResponse>;

/** Flatten all (3-7b): Agents is paused and every wallet flattened. */
export const flattenAllResponse = z.object({ wallets: z.number().int() });
export type FlattenAllResponse = z.infer<typeof flattenAllResponse>;

/**
 * The liquidation guard of a managed wallet (3-7b): an alert when a position comes this close to its
 * liquidation price, then reductions. Distances in basis points of the mark (1000 = 10%).
 */
export const liquidationGuardBody = z.object({
  enabled: z.boolean(),
  alertBps: z.number().int().min(200).max(5000),
  reduceBps: z.number().int().min(100).max(4999),
  reducePercent: z.number().int().min(10).max(100),
});
export type LiquidationGuardBody = z.infer<typeof liquidationGuardBody>;

export const liquidationGuardResponse = liquidationGuardBody.extend({
  /** True while no one changed the defaults. */
  defaults: z.boolean(),
});
export type LiquidationGuardResponse = z.infer<typeof liquidationGuardResponse>;

/** How a closed position ended: the kind of its last order, or the venue's own close. */
export const closedPositionCause = z.enum([
  'take-profit',
  'stop',
  'trailing',
  'breakeven',
  'time-exit',
  'limit',
  'market',
  'flatten',
  'guard',
  'liquidation',
  'adl',
  'other',
]);
export type ClosedPositionCause = z.infer<typeof closedPositionCause>;

/** A position opened and closed, rebuilt from its fills (Agents 3-10e). Amounts in USDC. */
export const closedPositionView = z.object({
  market: z.string(),
  side: z.enum(['long', 'short']),
  /** The largest size held, in coins. */
  size: decimalString,
  entryPrice: decimalString,
  exitPrice: decimalString,
  /** The leverage of the order that opened it, when it was ours. */
  leverage: z.number().int().nullable(),
  openedAt: isoDate,
  closedAt: isoDate,
  /** Profit booked by the venue, before fees and funding. */
  pnl: decimalString,
  fees: decimalString,
  /** Funding received while open (negative: paid). */
  funding: decimalString,
  /** pnl − fees + funding. */
  net: decimalString,
  cause: closedPositionCause,
});
export type ClosedPositionView = z.infer<typeof closedPositionView>;

export const tradeHistoryResponse = z.object({
  /** The most recently closed first. */
  positions: z.array(closedPositionView),
  /** Over every closed position, not only those listed. */
  totals: z.object({
    count: z.number().int(),
    wins: z.number().int(),
    pnl: decimalString,
    fees: decimalString,
    funding: decimalString,
    net: decimalString,
  }),
});
export type TradeHistoryResponse = z.infer<typeof tradeHistoryResponse>;
