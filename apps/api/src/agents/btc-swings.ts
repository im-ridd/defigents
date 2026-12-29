import type { BtcSwingsView } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { marketCandleHistory, type Database } from '@defigents/db';
import { BtcSwings, signalMarket } from '@defigents/strategies';

/** The start of every daily history, as the engine reads it (three years and more are needed). */
const HISTORY_START = new Date(Date.UTC(2017, 0, 1));
/** The reading changes once a day, when the worker has stored the day's candle. */
const KEEP_MS = 5 * 60_000;

/** Whether Bitcoin is calm or agitated now (ADR 0062), from the same daily candles the engine decides on. */
export class BtcSwingsReader {
  readonly #days: (to: Date) => Promise<readonly { readonly start: Date; readonly close: string }[]>;
  #read: { readonly at: number; readonly swings: Promise<BtcSwings> } | undefined;

  constructor(db: Database) {
    this.#days = (to) => marketCandleHistory(db, signalMarket('BTC'), '1d', HISTORY_START, to);
  }

  /** Null when the history does not tell. */
  async now(now: Date): Promise<BtcSwingsView | null> {
    const point = (await this.#history(now)).at(now.getTime());
    return point === null
      ? null
      : { state: point.state, since: new Date(point.since).toISOString(), ratio: point.ratio };
  }

  #history(now: Date): Promise<BtcSwings> {
    const at = now.getTime();
    if (this.#read !== undefined && at - this.#read.at < KEEP_MS) return this.#read.swings;
    const swings = this.#days(now).then(
      (rows) => new BtcSwings(rows.map(({ start, close }) => ({ start, close: decimal(close) }))),
    );
    this.#read = { at, swings };
    // A failed read is not kept: the next one asks again.
    swings.catch(() => {
      this.#read = undefined;
    });
    return swings;
  }
}
