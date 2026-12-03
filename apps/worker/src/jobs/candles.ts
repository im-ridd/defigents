import {
  compareDecimals,
  decimal,
  divideDecimals,
  type AssetId,
  type Candle,
  type CandleInterval,
  type CandleProvider,
  type DecimalString,
} from '@defigents/core';
import type { CandleRecord } from '@defigents/db';
import type { CandleStore, PricedChartAsset } from '../candle-store.ts';
import { errorText, log } from '../log.ts';

/**
 * Price candles of the coin charts (ADR 0021): every asset seen lately gets its hourly and daily
 * candles, from the first provider that has them; each run reads only what is new.
 */
export interface CandleDependencies {
  readonly store: CandleStore;
  /** In order of preference: an exchange's real candles first. */
  readonly providers: readonly CandleProvider[];
  readonly now?: () => Date;
}

const STEP_MS: Readonly<Record<CandleInterval, number>> = { '1h': 3_600_000, '1d': 86_400_000 };
/** Candles read the first time: a month of hours, about three years of days. */
const FIRST_READ: Readonly<Record<CandleInterval, number>> = { '1h': 750, '1d': 1000 };
/** Assets seen in a wallet within this time are charted. */
const SEEN_WITHIN_MS = 7 * 86_400_000;
const INTERVALS: readonly CandleInterval[] = ['1h', '1d'];

/** A group of assets read from the same start. */
export interface CandleWindow {
  readonly assets: readonly PricedChartAsset[];
  readonly from: Date;
  readonly count: number;
}

const floorTo = (time: number, step: number): number => Math.floor(time / step) * step;

/**
 * What to read: assets never read get the first window; the others start again from their newest
 * candle (it may have been still open), all from the oldest of them.
 */
export function plan(
  assets: readonly PricedChartAsset[],
  newest: ReadonlyMap<AssetId, Date>,
  interval: CandleInterval,
  now: Date,
): CandleWindow[] {
  const step = STEP_MS[interval];
  const end = floorTo(now.getTime(), step);
  const fresh = assets.filter((a) => !newest.has(a.asset));
  const known = assets.filter((a) => newest.has(a.asset));
  const windows: CandleWindow[] = [];
  if (fresh.length > 0) {
    windows.push({
      assets: fresh,
      from: new Date(end - (FIRST_READ[interval] - 1) * step),
      count: FIRST_READ[interval],
    });
  }
  if (known.length > 0) {
    const oldest = Math.min(...known.map((a) => newest.get(a.asset)?.getTime() ?? end));
    const count = Math.min(Math.floor((end - oldest) / step) + 1, FIRST_READ[interval]);
    windows.push({ assets: known, from: new Date(end - (count - 1) * step), count });
  }
  return windows;
}

/**
 * Candles that end near the price we know: a token named like a coin but priced like something
 * else is refused. The band is wide (a fifth either way), because the sources sample prices at
 * different moments, and lookalikes are off by far more.
 */
const LOW = decimal('0.8');
const HIGH = decimal('1.25');

export function believable(candles: readonly Candle[], priceUsd: DecimalString): boolean {
  const last = candles.at(-1);
  const ratio = last === undefined ? undefined : divideDecimals(last.close, priceUsd, 6);
  return ratio !== undefined && compareDecimals(ratio, LOW) >= 0 && compareDecimals(ratio, HIGH) <= 0;
}

const records = (asset: AssetId, interval: CandleInterval, candles: readonly Candle[]): CandleRecord[] =>
  candles.map((c) => ({
    assetId: asset,
    interval,
    start: c.start,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));

/** One provider on the assets left: what it answered and could be believed, saved. */
async function readWith(
  provider: CandleProvider,
  left: PricedChartAsset[],
  window: CandleWindow,
  interval: CandleInterval,
  store: CandleStore,
): Promise<{ saved: number; answered: Set<AssetId> }> {
  const asked = left.filter((a) => provider.supports(a));
  const answered = new Set<AssetId>();
  if (asked.length === 0) return { saved: 0, answered };
  // Past the provider's limit, the newest candles matter most.
  const count = Math.min(window.count, provider.maxCandles);
  const from = new Date(window.from.getTime() + (window.count - count) * STEP_MS[interval]);
  try {
    const answer = await provider.getCandles({ assets: asked, interval, from, count });
    const kept = asked.flatMap((a) => {
      const candles = answer.get(a.asset);
      return candles && believable(candles, a.priceUsd) ? records(a.asset, interval, candles) : [];
    });
    for (const record of kept) answered.add(record.assetId as AssetId);
    return { saved: kept.length === 0 ? 0 : await store.saveCandles(provider.id, kept), answered };
  } catch (error) {
    // The next provider takes over this run; this one is asked again at the next.
    log.warn('candles failed', { provider: provider.id, interval, error: errorText(error) });
    return { saved: 0, answered };
  }
}

async function readWindow(deps: CandleDependencies, window: CandleWindow, interval: CandleInterval): Promise<number> {
  let left = [...window.assets];
  let saved = 0;
  for (const provider of deps.providers) {
    if (left.length === 0) break;
    const result = await readWith(provider, left, window, interval, deps.store);
    saved += result.saved;
    left = left.filter((a) => !result.answered.has(a.asset));
  }
  return saved;
}

/** Hourly and daily candles of every asset seen lately; returns the candles written. */
export async function refreshCandles(deps: CandleDependencies): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const assets = await deps.store.chartAssets(new Date(now.getTime() - SEEN_WITHIN_MS));
  let saved = 0;
  for (const interval of INTERVALS) {
    const newest = await deps.store.newestCandles(
      assets.map((a) => a.asset),
      interval,
    );
    for (const window of plan(assets, newest, interval, now)) saved += await readWindow(deps, window, interval);
  }
  return saved;
}
