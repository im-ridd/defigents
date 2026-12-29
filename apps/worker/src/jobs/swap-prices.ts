import type { AssetId, Price, PriceProvider } from '@defigents/core';
import { errorText, log } from '../log.ts';
import { within } from './within.ts';

/** Less than a quote is waited for: a slow source must not take the other's prices away. */
const PATIENCE_MS = 7_000;

export type SwapPrices = Pick<PriceProvider, 'getPrices'>;

/** The app's own price sources. */
export interface OtherPrices {
  getPrices(assets: readonly AssetId[]): Promise<{ readonly prices: readonly Price[] }>;
}

async function orNone(asked: Promise<{ readonly prices: readonly Price[] }>, ms: number): Promise<readonly Price[]> {
  try {
    return (await within(ms, asked)).prices;
  } catch (error) {
    log.warn('market prices of a deposit swap not read', { error: errorText(error) });
    return [];
  }
}

/** The prices of this very moment for the coins that have them, and the app's sources for all the others. */
export function swapPrices(ofNow: SwapPrices, others: OtherPrices, patienceMs = PATIENCE_MS): SwapPrices {
  return {
    async getPrices({ assets }) {
      const first = await orNone(ofNow.getPrices({ assets }), patienceMs / 2);
      const missing = assets.filter((asset) => !first.some((price) => price.assetId === asset));
      const rest = missing.length === 0 ? [] : await orNone(others.getPrices(missing), patienceMs);
      return { prices: [...first, ...rest], assets: [] };
    },
  };
}
