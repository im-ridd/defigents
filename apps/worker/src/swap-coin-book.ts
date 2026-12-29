import { swapCoinCatalogue, type AssetId, type SwapCoin } from '@defigents/core';

type NameOf = (asset: AssetId) => string | undefined;

/**
 * The coins of the Swap page as the worker knows them now (docs/piani/fase-swap-4.md): the saved lists, kept in
 * memory because every quote needs them. The coins of the code are there from the start.
 */
export class SwapCoinBook {
  #coins: ReadonlyMap<AssetId, SwapCoin> = byAsset([]);

  replace(saved: readonly SwapCoin[]): void {
    this.#coins = byAsset(saved);
  }

  /** Also a coin that is no longer offered: a swap made with it is still told by its name. */
  coin(asset: AssetId): SwapCoin | undefined {
    return this.#coins.get(asset);
  }

  /** What a service calls the coins it swaps now, one way or both: for a new swap. */
  listedBy(provider: string): NameOf {
    return (asset) => {
      const coin = this.#coins.get(asset);
      const now = coin !== undefined && (coin.offeredBy.includes(provider) || coin.takenBy.includes(provider));
      return now ? coin.names[provider] : undefined;
    };
  }

  /** Whether it takes a coin at a deposit address. */
  takenBy(provider: string): (asset: AssetId) => boolean {
    return (asset) => this.#coins.get(asset)?.takenBy.includes(provider) === true;
  }

  /** What it calls them, or called them: for the swaps already open. */
  knownTo(provider: string): NameOf {
    return (asset) => this.#coins.get(asset)?.names[provider];
  }
}

const byAsset = (saved: readonly SwapCoin[]): ReadonlyMap<AssetId, SwapCoin> =>
  new Map(swapCoinCatalogue(saved).map((coin) => [coin.asset, coin]));
