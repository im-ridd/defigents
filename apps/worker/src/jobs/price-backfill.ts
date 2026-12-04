import { parseAssetId, REFERENCE_ASSETS, type AssetId, type PriceHistoryProvider } from '@defigents/core';
import { errorText, log } from '../log.ts';
import type { PriceHistoryStore } from '../price-history-store.ts';

const DAY_MS = 86_400_000;
/** Provider calls per run at most: the rest continues at the next run. */
const MAX_CALLS_PER_RUN = 300;
/** Consecutive failures that end a run (the provider is down or limiting us). */
const MAX_FAILURES = 5;

export interface PriceBackfillDependencies {
  readonly store: PriceHistoryStore;
  /** In order of preference: the first one that supports an asset's chain reads it. */
  readonly providers: readonly PriceHistoryProvider[];
  /** Windows already asked in this process: assets a provider knows only from some date on are not asked again. */
  readonly asked: Set<string>;
}

const startOfDay = (time: number): number => Math.floor(time / DAY_MS) * DAY_MS;

interface Window {
  readonly asset: AssetId;
  readonly provider: PriceHistoryProvider;
  readonly from: number;
  readonly to: number;
  /** Identifies the gap in `asked`. */
  readonly key: string;
}

/**
 * Daily past prices of every asset that moved in a wallet, from its first movement up to its oldest
 * price already stored (block 4d). Only assets that have a price today: the others are unknown to
 * every source. Each gap is read newest first, so a run cut short leaves a gap that is still
 * "before the oldest price" and the next run continues it.
 */
export async function backfillPrices(deps: PriceBackfillDependencies): Promise<number> {
  const windows = await gaps(deps);
  const run = { calls: 0, saved: 0, failures: 0 };
  for (const window of windows) {
    if (run.calls >= MAX_CALLS_PER_RUN || run.failures >= MAX_FAILURES) {
      deps.asked.delete(window.key);
      continue;
    }
    await fill(deps, window, run);
  }
  return run.saved;
}

/**
 * The reference assets (EURC, BTC) back to the oldest movement of any asset: the chart in euros or
 * bitcoin needs their rate at every point.
 */
function withReferences(starts: ReadonlyMap<AssetId, Date>): Map<AssetId, Date> {
  const out = new Map(starts);
  const times = [...starts.values()].map((d) => d.getTime());
  if (times.length === 0) return out;
  const oldest = new Date(Math.min(...times));
  for (const asset of REFERENCE_ASSETS) {
    const own = out.get(asset);
    if (own === undefined || oldest < own) out.set(asset, oldest);
  }
  return out;
}

/** Assets whose prices do not reach back to their first movement, with the gap to fill. */
async function gaps(deps: PriceBackfillDependencies): Promise<Window[]> {
  const starts = withReferences(await deps.store.assetStarts());
  const earliest = await deps.store.earliestPrices([...starts.keys()]);
  const windows: Window[] = [];
  for (const [asset, first] of starts) {
    const to = earliest.get(asset)?.getTime();
    const provider = deps.providers.find((p) => p.supportsChain(parseAssetId(asset).chainId));
    if (to === undefined || provider === undefined) continue;
    const from = startOfDay(first.getTime());
    const key = `${asset}|${String(from)}|${String(to)}`;
    if (to - from < DAY_MS || deps.asked.has(key)) continue;
    deps.asked.add(key);
    windows.push({ asset, provider, from, to, key });
  }
  return windows;
}

async function fill(
  deps: PriceBackfillDependencies,
  window: Window,
  run: { calls: number; saved: number; failures: number },
): Promise<void> {
  for (let to = window.to; to > window.from;) {
    if (run.calls >= MAX_CALLS_PER_RUN) {
      deps.asked.delete(window.key);
      return;
    }
    const days = Math.min(window.provider.maxDays, Math.ceil((to - window.from) / DAY_MS));
    const from = to - days * DAY_MS;
    run.calls++;
    try {
      const prices = await window.provider.getDailyPrices({ asset: window.asset, from: new Date(from), days });
      const older = prices.filter((p) => p.provenance.fetchedAt.getTime() < window.to);
      await deps.store.savePrices(older);
      run.saved += older.length;
      run.failures = 0;
    } catch (error) {
      run.failures++;
      deps.asked.delete(window.key);
      log.warn('past prices not read', { asset: window.asset, error: errorText(error) });
      return;
    }
    to = from;
  }
}
