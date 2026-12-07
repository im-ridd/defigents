import { addDecimals, roundDecimal } from '../decimal-math.ts';
import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';
import type { MarketMetric, MarketScope } from './model.ts';

/**
 * Liquidations (SM-2h, ADR 0035): the positions the venues close by force, read from their public
 * streams and kept as USD totals per venue, coin, side and hour (`liquidations-long`,
 * `liquidations-short`). Long liquidations are forced sales, short liquidations forced buys.
 */

/** The venues whose liquidations are read. */
export const LIQUIDATION_VENUES = ['binance', 'bybit', 'okx'] as const;

/** The metrics of the liquidations, USD per hour. */
export const LIQUIDATION_METRICS = ['liquidations-long', 'liquidations-short'] as const;

export type LiquidatedSide = 'long' | 'short';

export interface Liquidation {
  readonly venue: string;
  /** The coin, under its Hyperliquid name. */
  readonly coin: string;
  /** The side of the position closed. */
  readonly side: LiquidatedSide;
  readonly usd: DecimalString;
  /** When the venue closed it, in epoch milliseconds. */
  readonly atMs: number;
}

export interface LiquidationListener {
  /** Liquidations as they come, only of the scope's coins. */
  liquidations(batch: readonly Liquidation[]): void;
  /** The coins read now; the stream asks again on each connection and from time to time. */
  scope(): MarketScope | undefined;
}

/** A venue's liquidation stream: always open, reconnecting by itself, until it is stopped. */
export interface LiquidationStream extends Provider {
  /** Starts listening; the function returned stops it. */
  listen(listener: LiquidationListener): () => void;
}

/**
 * Liquidations older than this when they arrive are left out: a venue that replays old ones on a
 * new connection (OKX sends some from hours before) would count them twice.
 */
export const LIQUIDATION_MAX_AGE_MS = 5 * 60_000;
/** A clock ahead of ours by up to this much is still trusted. */
const CLOCK_SKEW_MS = 60_000;
const HOUR_MS = 3_600_000;
const USD_PLACES = 2;

interface Bucket {
  readonly venue: string;
  readonly coin: string;
  readonly side: LiquidatedSide;
  readonly hourMs: number;
  usd: DecimalString;
}

const metricOf = (side: LiquidatedSide) => (side === 'long' ? 'liquidations-long' : 'liquidations-short');
const SIDE_OF: Readonly<Record<string, LiquidatedSide>> = {
  'liquidations-long': 'long',
  'liquidations-short': 'short',
};

/**
 * Liquidations added up per venue, coin, side and hour until they are drained into figures. The
 * figures drained are amounts to add to the stored ones, not totals.
 */
export class LiquidationTally {
  readonly #buckets = new Map<string, Bucket>();

  /** Adds the liquidations that are recent at `receivedAtMs`; returns how many were added. */
  add(batch: readonly Liquidation[], receivedAtMs: number): number {
    let added = 0;
    for (const l of batch) {
      if (l.atMs < receivedAtMs - LIQUIDATION_MAX_AGE_MS || l.atMs > receivedAtMs + CLOCK_SKEW_MS) continue;
      this.#addTo(l.venue, l.coin, l.side, Math.floor(l.atMs / HOUR_MS) * HOUR_MS, l.usd);
      added += 1;
    }
    return added;
  }

  /** The amounts added since the last drain, one figure per venue, coin, side and hour. */
  drain(): MarketMetric[] {
    const figures = [...this.#buckets.values()].map((b): MarketMetric => ({
      venue: b.venue,
      metric: metricOf(b.side),
      subject: b.coin,
      value: roundDecimal(b.usd, USD_PLACES),
      at: new Date(b.hourMs),
    }));
    this.#buckets.clear();
    return figures;
  }

  /** Puts back figures drained but not saved, to be saved with the next ones. */
  restore(figures: readonly MarketMetric[]): void {
    for (const f of figures) {
      const side = SIDE_OF[f.metric];
      if (side !== undefined) this.#addTo(f.venue, f.subject, side, f.at.getTime(), f.value);
    }
  }

  #addTo(venue: string, coin: string, side: LiquidatedSide, hourMs: number, usd: DecimalString): void {
    const key = `${venue}|${coin}|${side}|${String(hourMs)}`;
    const bucket = this.#buckets.get(key);
    if (bucket) bucket.usd = addDecimals(bucket.usd, usd);
    else this.#buckets.set(key, { venue, coin, side, hourMs, usd });
  }
}
