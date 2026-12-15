import type { AssetId, DecimalString, Instrument, MarketListener, MarketTick, VenueAdapter } from '@defigents/core';

/**
 * What the engine knows of the markets (ADR 0042): the venue's instruments, read again now and then,
 * and the last streamed price of each. A price is only as fresh as the stream: the risk engine
 * refuses new risk on a stale one.
 */

export interface Mark {
  readonly price: DecimalString;
  readonly at: Date;
}

/** The latest mid of each market, as the stream delivers it. */
export class PriceBoard implements MarketListener {
  readonly #marks = new Map<AssetId, Mark>();
  readonly #markets: () => readonly AssetId[];
  readonly #onReconnect: () => void;
  #wasDown = false;

  constructor(options: { readonly markets: () => readonly AssetId[]; readonly onReconnect: () => void }) {
    this.#markets = options.markets;
    this.#onReconnect = options.onReconnect;
  }

  markets(): readonly AssetId[] {
    return this.#markets();
  }

  ticks(batch: readonly MarketTick[]): void {
    for (const tick of batch) this.#marks.set(tick.market, { price: tick.price, at: tick.at });
  }

  connection(state: 'up' | 'down'): void {
    if (state === 'down') {
      this.#wasDown = true;
      return;
    }
    // After a gap anything may have happened: every wallet reconciles now.
    if (this.#wasDown) this.#onReconnect();
    this.#wasDown = false;
  }

  mark(market: AssetId): Mark | null {
    return this.#marks.get(market) ?? null;
  }
}

const REFRESH_MS = 10 * 60_000;
/** A market not found is read again at most this often (a listing between two refreshes). */
const MISS_REFRESH_MS = 60_000;

/** The venue's markets by asset, read at start and every ten minutes. */
export class InstrumentBook {
  readonly #venue: Pick<VenueAdapter, 'instruments'>;
  readonly #now: () => number;
  #byMarket = new Map<AssetId, Instrument>();
  #readAt = Number.NEGATIVE_INFINITY;

  constructor(venue: Pick<VenueAdapter, 'instruments'>, now: () => number = Date.now) {
    this.#venue = venue;
    this.#now = now;
  }

  markets(): readonly AssetId[] {
    return [...this.#byMarket.keys()];
  }

  async refresh(): Promise<void> {
    const list = await this.#venue.instruments();
    this.#byMarket = new Map(list.map((i) => [i.market, i]));
    this.#readAt = this.#now();
  }

  async get(market: AssetId): Promise<Instrument | undefined> {
    const age = this.#now() - this.#readAt;
    const found = this.#byMarket.get(market);
    if (age > REFRESH_MS || (found === undefined && age > MISS_REFRESH_MS)) await this.refresh();
    return this.#byMarket.get(market);
  }
}
