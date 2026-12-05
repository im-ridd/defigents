import type { Candle, Fill } from './hl.ts';
import { isPerp, signedSize } from './metrics.ts';

/** Hyperliquid base-tier taker fee; a copier reacting to a fill always takes liquidity. */
export const TAKER_FEE = 0.00045;
/** Rough market-order slippage on liquid perps; HIP-3 and small coins are worse. */
export const SLIPPAGE = 0.0003;

export type PriceSeries = ReadonlyMap<string, readonly Candle[]>;

/** Price inside a 5-minute candle, linear between open and close. */
export function priceAt(candles: readonly Candle[], time: number): number | undefined {
  const first = candles[0];
  const last = candles.at(-1);
  if (!first || !last || time < first.t) return undefined;
  if (time > last.T) return last.c;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if ((candles[mid]?.t ?? 0) <= time) lo = mid;
    else hi = mid - 1;
  }
  const c = candles[lo];
  if (!c) return undefined;
  const frac = Math.min(1, Math.max(0, (time - c.t) / (c.T - c.t)));
  return c.o + (c.c - c.o) * frac;
}

interface Book {
  cash: number;
  position: number;
}

export interface CopyResult {
  delayMinutes: number;
  /** Mark-to-market PnL of the target over the window, funding excluded. */
  targetPnl: number;
  copyPnl: number;
  copiedFills: number;
  /** Fills in coins without candles (their coin is left out of both books). */
  unpricedFills: number;
}

function follow(book: Book, size: number, base: number): void {
  const executed = base * (1 + Math.sign(size) * SLIPPAGE);
  book.cash -= size * executed + Math.abs(size) * executed * TAKER_FEE;
  book.position += size;
}

/**
 * A follower who starts copying at `since`: it opens the target's positions at that moment and then
 * mirrors every perp fill, always `delayMs` late, at market, paying taker fee and slippage.
 * The target's book starts from the same positions valued at the price at `since`, so both books
 * measure the same window. `held` gives positions held through the whole window without fills.
 */
export function simulateCopy(
  fills: readonly Fill[],
  held: ReadonlyMap<string, number>,
  prices: PriceSeries,
  since: number,
  delayMs: number,
): CopyResult {
  const result: CopyResult = { delayMinutes: delayMs / 60_000, targetPnl: 0, copyPnl: 0, copiedFills: 0, unpricedFills: 0 };
  const byCoin = new Map<string, Fill[]>();
  for (const fill of fills.filter(isPerp)) byCoin.set(fill.coin, [...(byCoin.get(fill.coin) ?? []), fill]);
  const coins = new Set([...byCoin.keys(), ...held.keys()]);
  for (const coin of coins) {
    const coinFills = byCoin.get(coin) ?? [];
    const candles = prices.get(coin);
    const start = candles ? priceAt(candles, since) : undefined;
    const startCopy = candles ? priceAt(candles, since + delayMs) : undefined;
    const mark = candles?.at(-1)?.c;
    if (!candles || start === undefined || startCopy === undefined || mark === undefined) {
      result.unpricedFills += coinFills.length;
      continue;
    }
    const initial = coinFills[0]?.startPosition ?? held.get(coin) ?? 0;
    const target: Book = { cash: -initial * start, position: initial };
    const copy: Book = { cash: 0, position: 0 };
    if (initial !== 0) follow(copy, initial, startCopy);
    for (const fill of coinFills) {
      const size = signedSize(fill);
      target.cash -= size * fill.px + fill.fee;
      target.position += size;
      follow(copy, size, delayMs === 0 ? fill.px : (priceAt(candles, fill.time + delayMs) ?? fill.px));
      result.copiedFills += 1;
    }
    result.targetPnl += target.cash + target.position * mark;
    result.copyPnl += copy.cash + copy.position * mark;
  }
  return result;
}
