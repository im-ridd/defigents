import {
  HYPERLIQUID,
  perpAssetId,
  type FundingHistoryProvider,
  type MarketCandle,
  type MarketCandleProvider,
  type PerpBook,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import {
  BASKET_RULES,
  byVolume,
  candleDays,
  isBasketCoin,
  profileOf,
  signalHours,
  signalOf,
  type BasketPosition,
  type BasketQuotes,
  type BasketReading,
  type FundingSignal,
  type ScoredCoin,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * What the trials with many coins read of the markets: at every step what their coins traded at and paid,
 * at a review the daily candles of them all (ADR 0048, 0059); for the funding basket also the funding that
 * ranks them.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The venue keeps this many minutes of trades. */
const MAX_TAPE = 5000;
/** Reads failed in one review after which the source is down: the next hour tries again from the start. */
const MAX_FAILURES = 5;

/** A read that failed is one to make again, like a settlement that is not out yet. */
const NOT_READ: FundingSignal = { funding: undefined, late: true };

/** The venue the coins are traded on. */
export interface HeldSources {
  /** With every market it has. */
  readonly perps: PerpQuoteProvider;
  readonly candles: MarketCandleProvider;
  /** The funding it paid. */
  readonly paid: FundingHistoryProvider;
}

export interface BasketSources extends HeldSources {
  /** The funding the coins are ranked by. */
  readonly signal: FundingHistoryProvider;
}

/** The answer, or undefined when there was none: each read on its own, one failing leaves the others. */
async function attempt<T>(what: string, coin: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    log.warn(`simulated coins: ${what} failed`, { coin, error: errorText(error) });
    return undefined;
  }
}

const marketOf = (coin: string): ReturnType<typeof perpAssetId> => perpAssetId(HYPERLIQUID, coin);

export async function readQuotes({ perps }: HeldSources): Promise<BasketQuotes> {
  return new Map((await perps.quotes()).map((q) => [q.coin, q]));
}

export const readBook = ({ perps }: HeldSources, coin: string): Promise<PerpBook | undefined> =>
  attempt('order book', coin, () => perps.book(coin));

export interface HeldReading {
  /** What each coin traded at since it was last checked; the ones not read are missing. */
  readonly tapes: ReadonlyMap<string, PerpTape>;
  /** The rate paid on a coin in the hour starting at `hour`. */
  readonly rate: (coin: string, hour: number) => ScoredCoin['funding'] | undefined;
}

/** The trades and the funding of the coins held, since the last step. */
export async function readHeld(
  { perps, paid }: HeldSources,
  positions: readonly BasketPosition[],
  fundedHour: number,
  now: number,
): Promise<HeldReading> {
  const tapes = new Map<string, PerpTape>();
  const rates = new Map<string, ScoredCoin['funding']>();
  const [from, to] = [new Date(fundedHour + HOUR), new Date(Math.floor(now / HOUR) * HOUR - HOUR)];
  for (const { coin, checkedAt } of positions) {
    const first = Math.floor(Math.max(checkedAt, now - (MAX_TAPE - 1) * MINUTE) / MINUTE) * MINUTE;
    const tape = await attempt('trades', coin, () => perps.tape(coin, first, Math.ceil((now - first) / MINUTE)));
    if (tape !== undefined) tapes.set(coin, tape);
    if (from > to) continue;
    const hours = await attempt('funding paid', coin, () => paid.fundingHistory({ market: marketOf(coin), from, to }));
    for (const { at, rate } of hours ?? []) rates.set(`${coin}/${String(at.getTime())}`, rate);
  }
  return { tapes, rate: (coin, hour) => rates.get(`${coin}/${String(hour)}`) };
}

export interface DailyReads {
  readonly candles: ReadonlyMap<string, readonly MarketCandle[]>;
  /** The coins they could not be read for. */
  readonly unread: readonly string[];
}

/** Too many reads failed to be the fault of single markets. */
export const isDown = (unread: readonly string[]): boolean => unread.length > MAX_FAILURES;

/** The daily candles of the markets worth reading, and of the coins held; it gives up when the source is down. */
export async function readDays(
  { candles }: HeldSources,
  quotes: BasketQuotes,
  days: { readonly from: Date; readonly to: Date },
  held: ReadonlySet<string> = new Set(),
): Promise<DailyReads> {
  const read = new Map<string, readonly MarketCandle[]>();
  const unread: string[] = [];
  for (const { coin, volume24h } of quotes.values()) {
    if (isDown(unread)) break;
    const isWorth = isBasketCoin(coin) && Number(volume24h) >= BASKET_RULES.worthReading;
    if (!isWorth && !held.has(coin)) continue;
    const answer = await attempt('daily candles', coin, () =>
      candles.marketCandles({ market: marketOf(coin), interval: '1d', ...days }),
    );
    if (answer === undefined) unread.push(coin);
    else read.set(coin, answer);
  }
  return { candles: read, unread };
}

/** The coins that qualify for a Monday, the most traded first, each with its funding of the week. */
export async function readForReview(
  sources: BasketSources,
  quotes: BasketQuotes,
  monday: number,
): Promise<BasketReading> {
  const { candles, unread: withoutCandles } = await readDays(sources, quotes, candleDays(monday));
  const unread = [...withoutCandles];
  const profiles = [...candles].flatMap(([coin, days]) => profileOf(coin, days, monday) ?? []);
  const coins: ScoredCoin[] = [];
  for (const profile of profiles.toSorted(byVolume)) {
    if (isDown(unread) || coins.length === BASKET_RULES.universe) break;
    const { coin } = profile;
    const rates = await attempt('funding on Binance', coin, () =>
      sources.signal.fundingHistory({ market: marketOf(coin), ...signalHours(monday) }),
    );
    const { funding, late } = rates === undefined ? NOT_READ : signalOf(rates, monday);
    if (late) unread.push(coin);
    else if (funding !== undefined) coins.push({ ...profile, funding });
  }
  return { monday, coins: isDown(unread) ? [] : coins, unread };
}
