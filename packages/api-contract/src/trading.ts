import { z } from 'zod';
import { managedWalletParams, venueNetwork } from './agents.ts';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * Manual trading on Hyperliquid (Agents 3-6b, ADR 0042): the markets to choose from, orders placed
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

/** A new order: an entry, with a take profit and a stop sent along if asked. */
export const placeOrderBody = z
  .object({
    market: z.string().min(3).max(200),
    side: z.enum(['buy', 'sell']),
    /** Coins of the market (BTC for the BTC perp), rounded down to the lot. */
    size: positiveDecimal,
    type: z.enum(['market', 'limit']),
    /** Required for a limit order. */
    price: positiveDecimal.optional(),
    postOnly: z.boolean().default(false),
    leverage: z.number().int().min(1).max(20),
    takeProfit: positiveDecimal.optional(),
    stopLoss: positiveDecimal.optional(),
  })
  .refine((body) => body.type === 'market' || body.price !== undefined, {
    message: 'A limit order needs a price',
    path: ['price'],
  });
export type PlaceOrderBody = z.infer<typeof placeOrderBody>;

export const closePositionBody = z.object({ market: z.string().min(3).max(200) });
export type ClosePositionBody = z.infer<typeof closePositionBody>;

export const tradeOrderParams = managedWalletParams.extend({ orderId: uuid });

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
  type: z.enum(['market', 'limit', 'take-profit', 'stop']),
  /** The limit, or the worst price a market or trigger order accepts. */
  price: decimalString,
  triggerPrice: decimalString.nullable(),
  postOnly: z.boolean(),
  reduceOnly: z.boolean(),
  leverage: z.number().int().nullable(),
  /** The entry a take profit or stop goes with. */
  parentId: uuid.nullable(),
  status: tradeOrderStatus,
  reason: z.string().nullable(),
  cancelRequested: z.boolean(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type TradeOrderView = z.infer<typeof tradeOrderView>;

export const tradeOrdersResponse = z.object({ orders: z.array(tradeOrderView) });
export type TradeOrdersResponse = z.infer<typeof tradeOrdersResponse>;

export const placedOrderResponse = z.object({ orders: z.array(tradeOrderView) });
export type PlacedOrderResponse = z.infer<typeof placedOrderResponse>;
