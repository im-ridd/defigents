import {
  mergeSwapCoins,
  withSwapCoinLogos,
  type AssetId,
  type SwapCoin,
  type SwapCoinLister,
  type SwapCoinLists,
  type SwapCoinLogos,
} from '@defigents/core';
import { errorText, log } from '../log.ts';

/** The services whose lists make the coins of the Swap page (docs/piani/fase-swap-4.md). */
export interface SwapCoinSources {
  readonly listers: readonly SwapCoinLister[];
  readonly logos: SwapCoinLogos;
}

export interface SwapCoinsDependencies extends SwapCoinSources {
  readonly saved: () => Promise<readonly SwapCoin[]>;
  /** Returns how many were written. */
  readonly save: (coins: readonly SwapCoin[]) => Promise<number>;
  /** Told what is saved, for the quotes to come. */
  readonly onSaved: (coins: readonly SwapCoin[]) => void;
}

/** The lists that could be read; throws when none could. */
async function readLists(listers: readonly SwapCoinLister[]): Promise<readonly SwapCoinLists[]> {
  const answers = await Promise.allSettled(listers.map((lister) => lister.list()));
  const lists: SwapCoinLists[] = [];
  let failure: unknown;
  for (const [index, { id: provider }] of listers.entries()) {
    const answer = answers[index];
    if (answer?.status === 'fulfilled') {
      lists.push({ provider, coins: answer.value });
    } else {
      failure = answer?.reason;
      log.warn('coins of a swap service not read', { provider, error: errorText(failure) });
    }
  }
  if (lists.length === 0) throw failure instanceof Error ? failure : new Error('no list of swap coins');
  return lists;
}

/** Without them the page shows the letters of the coin. */
async function findLogos(logos: SwapCoinLogos, coins: readonly SwapCoin[]): Promise<ReadonlyMap<AssetId, string>> {
  const missing = coins.filter((coin) => coin.logoUrl === null).map((coin) => coin.asset);
  if (missing.length === 0) return new Map();
  try {
    return await logos.logos(missing);
  } catch (error) {
    log.warn('logos of the swap coins not read', { error: errorText(error) });
    return new Map();
  }
}

/**
 * Brings the coins of the Swap page up to date with the lists of the services: new ones come in, the ones nobody
 * lists any more are no longer offered. A service that does not answer keeps the coins it had.
 */
export async function refreshSwapCoins(deps: SwapCoinsDependencies): Promise<number> {
  const lists = await readLists(deps.listers);
  const { coins, conflicts } = mergeSwapCoins(await deps.saved(), lists);
  if (conflicts.length > 0) log.warn('swap coins listed with other decimals', { conflicts });
  const written = await deps.save(withSwapCoinLogos(coins, await findLogos(deps.logos, coins)));
  deps.onSaved(await deps.saved());
  return written;
}
