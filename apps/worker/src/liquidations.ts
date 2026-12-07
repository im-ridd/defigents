import { LiquidationTally, type LiquidationStream, type MarketMetric } from '@defigents/core';
import type { Clock } from '@defigents/providers';
import { errorText, log } from './log.ts';

/**
 * Liquidations (SM-2h, ADR 0035): the venues' streams kept open in the worker, their liquidations
 * added up in memory and written every minute as amounts added to the hour's totals. A restart
 * loses at most the last minute.
 */

const FLUSH_MS = 60_000;
/** How often the coins read are asked again (Hyperliquid's reading every 15 minutes). */
const SCOPE_MS = 15 * 60_000;

export interface LiquidationDependencies {
  readonly streams: readonly LiquidationStream[];
  /** The coins read now, under their Hyperliquid names. */
  readonly coins: () => Promise<readonly string[]>;
  /** Adds the figures to the stored ones. */
  readonly add: (figures: readonly MarketMetric[]) => Promise<number>;
  readonly clock: Clock;
}

/** Writes what was counted since the last write; what fails to be written waits for the next. */
export async function flushLiquidations(tally: LiquidationTally, add: LiquidationDependencies['add']): Promise<number> {
  const figures = tally.drain();
  if (figures.length === 0) return 0;
  try {
    return await add(figures);
  } catch (error) {
    tally.restore(figures);
    log.warn('liquidations not written, kept for the next minute', { error: errorText(error) });
    return 0;
  }
}

/** Opens the streams; the function returned closes them and writes what is left. */
export async function startLiquidations(deps: LiquidationDependencies): Promise<() => Promise<void>> {
  const tally = new LiquidationTally();
  let coins: readonly string[] = [];
  const readCoins = async (): Promise<void> => {
    try {
      coins = await deps.coins();
    } catch (error) {
      log.warn('liquidations: coins not read', { error: errorText(error) });
    }
  };
  await readCoins();
  const listener = {
    liquidations: (batch: Parameters<typeof tally.add>[0]) => {
      tally.add(batch, deps.clock.now());
    },
    // Before the first Hyperliquid reading there are no coins: nothing is kept yet.
    scope: () => ({ coins }),
  };
  const stops = deps.streams.map((stream) => stream.listen(listener));
  let flushing = Promise.resolve(0);
  const flush = setInterval(() => {
    flushing = flushing.then(() => flushLiquidations(tally, deps.add));
  }, FLUSH_MS);
  const scope = setInterval(() => {
    void readCoins();
  }, SCOPE_MS);
  return async () => {
    clearInterval(flush);
    clearInterval(scope);
    for (const stop of stops) stop();
    await flushing;
    await flushLiquidations(tally, deps.add);
  };
}
