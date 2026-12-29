import { closedCandles, HYPERLIQUID, perpAssetId, type MarketCandleProvider } from '@defigents/core';
import type { Clock } from '@defigents/providers';
import {
  barOf,
  followIdea,
  IDEA_RULES,
  IDEA_SIGNALS,
  lookForIdeas,
  startOf,
  timeframeMs,
  withBtcDay,
  type Bar,
  type BtcSwings,
  type IdeaLook,
  type IdeaPlan,
  type IdeaProgress,
  type IdeaResult,
  type IdeaSignal,
  type NewIdea,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * The trade ideas (Agents 14, ADR 0064): when a candle closes, the open idea of each signal and coin is
 * followed to its end, then a new one is written down if that candle gave it. Public prices only, no
 * account: whether to trade it is a person's choice, and the record is the same either way.
 */

export interface OpenIdea {
  readonly id: string;
  readonly plan: IdeaPlan;
  readonly progress: IdeaProgress;
}

export interface TradeIdeaStore {
  /** The open idea of a signal on a coin: one at most. */
  open(signal: IdeaSignal, coin: string): Promise<OpenIdea | null>;
  /** False when it had already ended. */
  follow(id: string, progress: IdeaProgress, result: IdeaResult | null): Promise<boolean>;
  /** False when it is already there, or the signal still has an open one on that coin. */
  add(signal: IdeaSignal, idea: NewIdea, progress: IdeaProgress): Promise<boolean>;
}

export interface TradeIdeaDependencies {
  readonly providers: readonly MarketCandleProvider[];
  /** Bitcoin's swings, from its daily closes. */
  readonly swings: (now: Date) => Promise<BtcSwings>;
  readonly store: TradeIdeaStore;
  readonly clock: Clock;
}

/** An idea is worth telling for this share of a candle after its close: later the price has moved on. */
const FRESH = 0.25;

/** Coins failing one after the other that end a run: their source is down, and asking on would only take time. */
const DOWN = 3;

/** What a signal has to look at: the candle of a coin that closed at `closed` (ms). */
interface Look {
  readonly signal: IdeaSignal;
  readonly coin: string;
  readonly length: number;
  readonly closed: number;
}

/** What one run reads once, for all the signals that need it. */
interface Readings {
  readonly now: number;
  readonly swings: BtcSwings;
  readonly bars: Map<string, Promise<Bar[]>>;
}

const keyOf = ({ signal, coin }: Look): string => `${signal} ${coin}`;

export class TradeIdeaFinder {
  readonly #deps: TradeIdeaDependencies;
  /** The last candle looked at (its close, ms), per signal and coin: until a restart, which looks again. */
  readonly #seen = new Map<string, number>();

  constructor(deps: TradeIdeaDependencies) {
    this.#deps = deps;
  }

  /**
   * Looks at every candle closed since the last run; returns how many ideas were found or ended. A coin that fails
   * leaves the others and is looked at again at the next run; the job still fails at the end.
   */
  async run(): Promise<number> {
    const now = this.#deps.clock.now();
    const due = this.#due(now);
    if (due.length === 0) return 0;
    const readings: Readings = { now, swings: await this.#deps.swings(new Date(now)), bars: new Map() };
    const failures: unknown[] = [];
    let inARow = 0;
    let changes = 0;
    for (const look of due) {
      if (inARow === DOWN) break;
      try {
        changes += await this.#look(look, readings);
        inARow = 0;
      } catch (error) {
        failures.push(error);
        inARow += 1;
        log.warn('trade ideas failed', { signal: look.signal, coin: look.coin, error: errorText(error) });
      }
    }
    if (failures.length > 0) throw failures[0];
    return changes;
  }

  #due(now: number): Look[] {
    return IDEA_SIGNALS.flatMap((signal) => {
      const length = timeframeMs(IDEA_RULES[signal].timeframe);
      const closed = Math.floor(now / length) * length;
      return IDEA_RULES[signal].coins
        .map((coin) => ({ signal, coin, length, closed }))
        .filter((look) => (this.#seen.get(keyOf(look)) ?? 0) < closed);
    });
  }

  async #look(look: Look, readings: Readings): Promise<number> {
    const { now, swings, bars: read } = readings;
    const { signal, coin, length, closed } = look;
    const bars = await this.#bars(look, now, read);
    const last = bars.at(-1);
    const isThere = last !== undefined && last.time + length === closed;
    const isFresh = now - closed <= FRESH * length;
    // The source has not served that candle yet: the next run asks again, as long as it still matters.
    if (!isThere && isFresh) return 0;
    const found = lookForIdeas(signal, coin, bars, swings);
    const ended = await this.#follow(look, found);
    const added = isThere && isFresh && found.latest !== null && (await this.#add(look, found.latest, readings));
    this.#seen.set(keyOf(look), closed);
    return Number(ended) + Number(added);
  }

  /** Follows the open idea on the candles closed since; tells whether it ended. */
  async #follow({ signal, coin, length }: Look, found: IdeaLook): Promise<boolean> {
    const open = await this.#deps.store.open(signal, coin);
    if (open === null) return false;
    const { progress, result } = followIdea(open.plan, open.progress, found.candlesFor(open.plan.side), length);
    if (progress.through === open.progress.through) return false;
    const saved = await this.#deps.store.follow(open.id, progress, result);
    return saved && result !== null;
  }

  async #add(look: Look, idea: NewIdea, { now, bars }: Readings): Promise<boolean> {
    // What Bitcoin did is only told: an idea does not wait for it.
    const btc = await this.#bars({ ...look, coin: 'BTC' }, now, bars).catch(() => []);
    return this.#deps.store.add(look.signal, withBtcDay(idea, btc, look.length), startOf(idea.plan, idea.atr));
  }

  /** The closed candles of a coin, read once a run for the signals that share them. */
  #bars({ signal, coin, length, closed }: Look, now: number, read: Map<string, Promise<Bar[]>>): Promise<Bar[]> {
    const { source, timeframe, candles } = IDEA_RULES[signal];
    const key = `${source} ${timeframe} ${coin}`;
    const known = read.get(key);
    if (known !== undefined) return known;
    const market = perpAssetId(HYPERLIQUID, coin);
    const provider = this.#deps.providers.find((p) => p.source === source && p.supports(market));
    if (provider === undefined) return Promise.reject(new Error(`no ${source} candles for ${coin}`));
    const request = { market, interval: timeframe, from: new Date(closed - candles * length), to: new Date(now) };
    const bars = provider.marketCandles(request).then((all) => closedCandles(all, timeframe, now).map(barOf));
    read.set(key, bars);
    return bars;
  }
}
