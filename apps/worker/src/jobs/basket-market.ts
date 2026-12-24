import {
  HYPERLIQUID,
  perpAssetId,
  type FundingHistoryProvider,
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
  type CoinProfile,
  type FundingSignal,
  type ScoredCoin,
} from '@defigents/strategies';
import { errorText, log } from '../log.ts';

/**
 * What the baskets of coins read of the markets (Agents 7, ADR 0048): at every step what their coins
 * traded at and paid, on Mondays the candles and the funding that rank them all.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The venue keeps this many minutes of trades. */
const MAX_TAPE = 5000;
/** Reads failed in one review after which the source is down: the next hour tries again from the start. */
const MAX_FAILURES = 5;

/** A read that failed is one to make again, like a settlement that is not out yet. */
const NOT_READ: FundingSignal = { funding: undefined, late: true };

export interface BasketSources {
  /** The venue the coins are traded on, with every market it has. */
  readonly perps: PerpQuoteProvider;
  readonly candles: MarketCandleProvider;
  /** The funding that venue paid, and the one the coins are ranked by. */
  readonly paid: FundingHistoryProvider;
  readonly signal: FundingHistoryProvider;
}

/** The answer, or undefined when there was none: each read on its own, one failing leaves the others. */
async function attempt<T>(what: string, coin: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    log.warn(`coin basket: ${what} failed`, { coin, error: errorText(error) });
    return undefined;
  }
}

const marketOf = (coin: string): ReturnType<typeof perpAssetId> => perpAssetId(HYPERLIQUID, coin);

export async function readQuotes({ perps }: BasketSources): Promise<BasketQuotes> {
  return new Map((await perps.quotes()).map((q) => [q.coin, q]));
}

export const readBook = ({ perps }: BasketSources, coin: string): Promise<PerpBook | undefined> =>
  attempt('order book', coin, () => perps.book(coin));

export interface HeldReading {
  /** What each coin traded at since it was last checked; the ones not read are missing. */
  readonly tapes: ReadonlyMap<string, PerpTape>;
  /** The rate paid on a coin in the hour starting at `hour`. */
  readonly rate: (coin: string, hour: number) => ScoredCoin['funding'] | undefined;
}

/** The trades and the funding of the coins held, since the last step. */
export async function readHeld(
  { perps, paid }: BasketSources,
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

/** The coins that qualify for a Monday, the most traded first, each with its funding of the week. */
export async function readForReview(
  sources: BasketSources,
  quotes: BasketQuotes,
  monday: number,
): Promise<BasketReading> {
  const unread: string[] = [];
  const isDown = (): boolean => unread.length > MAX_FAILURES;
  const profiles = await readProfiles(sources, quotes, monday, unread, isDown);
  const coins: ScoredCoin[] = [];
  for (const profile of profiles.toSorted(byVolume)) {
    if (isDown() || coins.length === BASKET_RULES.universe) break;
    const { coin } = profile;
    const rates = await attempt('funding on Binance', coin, () =>
      sources.signal.fundingHistory({ market: marketOf(coin), ...signalHours(monday) }),
    );
    const { funding, late } = rates === undefined ? NOT_READ : signalOf(rates, monday);
    if (late) unread.push(coin);
    else if (funding !== undefined) coins.push({ ...profile, funding });
  }
  return { monday, coins: isDown() ? [] : coins, unread };
}

async function readProfiles(
  { candles }: BasketSources,
  quotes: BasketQuotes,
  monday: number,
  unread: string[],
  isDown: () => boolean,
): Promise<CoinProfile[]> {
  const profiles: CoinProfile[] = [];
  for (const { coin, volume24h } of quotes.values()) {
    if (isDown()) break;
    if (!isBasketCoin(coin) || Number(volume24h) < BASKET_RULES.worthReading) continue;
    const days = await attempt('daily candles', coin, () =>
      candles.marketCandles({ market: marketOf(coin), interval: '1d', ...candleDays(monday) }),
    );
    if (days === undefined) unread.push(coin);
    else profiles.push(...[profileOf(coin, days, monday)].filter((p) => p !== undefined));
  }
  return profiles;
}
