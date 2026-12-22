import type { AssetId, ChainId } from '../ids/caip.ts';
import type { Candle, Provider } from '../portfolio/ports.ts';
import type { VenueNetwork } from './venue.ts';

/**
 * Price candles of a venue's market (Agents 3-10c): the chart of the trade ticket, with the entry,
 * the exits and the liquidation drawn over it. The venue's own prices (a perp's trades), not the
 * spot price of the coin.
 */

/**
 * The widths the charts use: a ticket's (a day in quarters of an hour, a week in hours, a month in 4 hours)
 * and a bot's, which is its strategy's.
 */
export const VENUE_CANDLE_INTERVALS = ['15m', '1h', '4h', '1d'] as const;
export type VenueCandleInterval = (typeof VENUE_CANDLE_INTERVALS)[number];

export interface VenueCandleRequest {
  readonly market: AssetId;
  readonly interval: VenueCandleInterval;
  /** The first candle wanted; the venue may start later (a newer market). */
  readonly from: Date;
  readonly to: Date;
}

export interface VenueCandles extends Provider {
  readonly venue: ChainId;
  readonly network: VenueNetwork;
  /** Candles one request returns at most. */
  readonly maxCandles: number;
  /** Oldest first, prices in the venue's quote (USDC); none for a market the venue does not list. */
  candles(request: VenueCandleRequest): Promise<readonly Candle[]>;
}
