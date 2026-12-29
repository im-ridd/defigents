import {
  isOfferedSwapCoin,
  mergeSwapCoins,
  withSwapCoinListing,
  withSwapCoinLogos,
  type AssetId,
  type ChainId,
  type SwapCoin,
  type SwapCoinFinder,
  type SwapCoinLister,
  type SwapCoinLists,
  type SwapCoinLogos,
} from '@defigents/core';
import {
  findSwapTokensData,
  keepSwapTokenData,
  type FindSwapTokensResult,
  type KeepSwapTokenResult,
} from '@defigents/jobs';
import { errorText, log } from '../log.ts';
import { within } from './within.ts';

/** The services whose lists make the coins of the Swap page (docs/piani/fase-swap-4.md). */
export interface SwapCoinSources {
  readonly listers: readonly SwapCoinLister[];
  readonly logos: SwapCoinLogos;
}

/** Where the coins are kept. */
export interface SwapCoinShelf {
  readonly saved: () => Promise<readonly SwapCoin[]>;
  /** Returns how many were written. */
  readonly save: (coins: readonly SwapCoin[]) => Promise<number>;
  /** Told what is saved, for the quotes to come. */
  readonly onSaved: (coins: readonly SwapCoin[]) => void;
}

export type SwapCoinsDependencies = SwapCoinSources & SwapCoinShelf;

const knownTo = (provider: string, saved: readonly SwapCoin[]): AssetId[] =>
  saved.filter((coin) => coin.names[provider] !== undefined).map((coin) => coin.asset);

/** The lists that could be read; throws when none could. */
async function readLists(
  listers: readonly SwapCoinLister[],
  saved: readonly SwapCoin[],
): Promise<readonly SwapCoinLists[]> {
  const answers = await Promise.allSettled(listers.map((lister) => lister.list(knownTo(lister.id, saved))));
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
  const missing = coins.filter((coin) => coin.logoUrl === null && coin.verified).map((coin) => coin.asset);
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
  const saved = await deps.saved();
  const { coins, conflicts } = mergeSwapCoins(saved, await readLists(deps.listers, saved));
  if (conflicts.length > 0) log.warn('swap coins listed with other decimals', { conflicts });
  const written = await deps.save(withSwapCoinLogos(coins, await findLogos(deps.logos, coins)));
  deps.onSaved(await deps.saved());
  return written;
}

/** A service slower than this is not waited for: the user is looking. */
const PATIENCE_MS = 10_000;

/** What answers the search of the Swap page. */
export interface SwapTokenSearch extends SwapCoinShelf {
  readonly finder: SwapCoinFinder;
}

/** The tokens a service swaps besides the coins of its list. */
export async function findSwapTokens({ finder }: SwapTokenSearch, data: unknown): Promise<FindSwapTokensResult> {
  const { text, chain } = findSwapTokensData.parse(data);
  const found = await within(PATIENCE_MS, finder.find(text, chain as ChainId | null));
  return {
    provider: finder.id,
    tokens: found.map(({ asset, symbol, decimals, network, logoUrl, verified, fullName }) => ({
      asset,
      symbol,
      decimals,
      network,
      logoUrl,
      verified,
      fullName,
    })),
  };
}

/**
 * Puts a token the user picked among the coins, as the service describes it now: nothing of what the page says is
 * believed but which token it is.
 */
export async function keepSwapToken(search: SwapTokenSearch, data: unknown): Promise<KeepSwapTokenResult> {
  const asset = keepSwapTokenData.parse(data).asset as AssetId;
  const known = (await search.saved()).find((coin) => coin.asset === asset);
  if (known && isOfferedSwapCoin(known)) return { status: 'kept' };
  const listed = await within(PATIENCE_MS, search.finder.describe(asset));
  const coin = listed && withSwapCoinListing(known, search.finder.id, listed);
  if (coin === undefined) return { status: 'unknown' };
  await search.save([coin]);
  search.onSaved(await search.saved());
  return { status: 'kept' };
}
