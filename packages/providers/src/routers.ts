import {
  parseAssetId,
  type ActivityReport,
  type AssetId,
  type AssetInfo,
  type BalanceProvider,
  type BalanceReport,
  type ChainActivityProvider,
  type ChainId,
  type Price,
  type PriceProvider,
  type WalletAddress,
} from '@defigents/core';
import type { Clock } from './clock.ts';
import { systemClock } from './clock.ts';
import { withFallback, type ItemFailure } from './fallback.ts';
import type { ProviderRegistry } from './registry.ts';

const identity = (chain: ChainId): ChainId => chain;

function asChainFailures(failed: readonly ItemFailure<ChainId>[]): BalanceReport['failed'] {
  return failed.map((f) => ({ chainId: f.item, reason: f.reason }));
}

function asItemFailures(failed: BalanceReport['failed']): ItemFailure<ChainId>[] {
  return failed.map((f) => ({ item: f.chainId, reason: f.reason }));
}

/** A balance report that also says which adapter covered each chain (provenance, ADR 0002). */
export interface RoutedBalanceReport extends BalanceReport {
  readonly sources: Readonly<Partial<Record<ChainId, string>>>;
}

/** Balances of a wallet on several chains, each chain from the first adapter that reads it. */
export class BalanceRouter {
  readonly #registry: ProviderRegistry<BalanceProvider>;

  constructor(registry: ProviderRegistry<BalanceProvider>) {
    this.#registry = registry;
  }

  async getBalances(wallet: WalletAddress, chains: readonly ChainId[]): Promise<RoutedBalanceReport> {
    const outcome = await withFallback({
      registry: this.#registry,
      items: chains,
      chainOf: identity,
      call: async (provider, group) => {
        const report = await provider.getBalances({ wallet, chains: group });
        // Trust only chains that were asked and reported as covered.
        const covered = new Set(report.covered.filter((c) => group.includes(c)));
        const inCovered = (id: AssetId): boolean => covered.has(parseAssetId(id).chainId);
        return {
          done: [...covered],
          failed: asItemFailures(report.failed),
          result: {
            covered: [...covered],
            balances: report.balances.filter((b) => covered.has(b.chainId)),
            assets: report.assets.filter((a) => inCovered(a.assetId)),
          },
        };
      },
    });
    const sources: Partial<Record<ChainId, string>> = {};
    for (const { provider, result } of outcome.results) {
      for (const chain of result.covered) sources[chain] = provider;
    }
    return {
      balances: outcome.results.flatMap((r) => r.result.balances),
      assets: outcome.results.flatMap((r) => r.result.assets),
      covered: outcome.done,
      failed: asChainFailures(outcome.failed),
      sources,
    };
  }
}

/** Chains where a wallet has been used, each chain from the first adapter that answers. */
export class ActivityRouter {
  readonly #registry: ProviderRegistry<ChainActivityProvider>;

  constructor(registry: ProviderRegistry<ChainActivityProvider>) {
    this.#registry = registry;
  }

  async getActivity(wallet: WalletAddress, chains: readonly ChainId[]): Promise<ActivityReport> {
    const outcome = await withFallback({
      registry: this.#registry,
      items: chains,
      chainOf: identity,
      call: async (provider, group) => {
        const report = await provider.getActivity({ wallet, chains: group });
        const checked = new Set(report.checked.filter((c) => group.includes(c)));
        return {
          done: [...checked],
          failed: asItemFailures(report.failed),
          result: report.active.filter((c) => checked.has(c)),
        };
      },
    });
    return {
      active: outcome.results.flatMap((r) => r.result),
      checked: outcome.done,
      failed: asChainFailures(outcome.failed),
    };
  }
}

export interface RoutedPrices {
  readonly prices: readonly Price[];
  readonly assets: readonly AssetInfo[];
  /** Assets no provider could price. */
  readonly missing: readonly AssetId[];
}

export interface PriceRouterOptions {
  /** How long a price is reused without asking again. */
  readonly ttlMs: number;
  /**
   * How long an asset nobody could price is not asked again (spam tokens would otherwise burn
   * the small budgets of the backup providers at every run).
   */
  readonly missTtlMs: number;
  readonly clock?: Clock | undefined;
}

/** USD prices with an in-memory cache; assets without a price go to the next adapter. */
export class PriceRouter {
  readonly #registry: ProviderRegistry<PriceProvider>;
  readonly #ttlMs: number;
  readonly #missTtlMs: number;
  readonly #clock: Clock;
  /** `price` undefined = nobody could price the asset (negative cache). */
  readonly #cache = new Map<AssetId, { price: Price | undefined; expiresAt: number }>();

  constructor(registry: ProviderRegistry<PriceProvider>, options: PriceRouterOptions) {
    this.#registry = registry;
    this.#ttlMs = options.ttlMs;
    this.#missTtlMs = options.missTtlMs;
    this.#clock = options.clock ?? systemClock;
  }

  async getPrices(assets: readonly AssetId[]): Promise<RoutedPrices> {
    const now = this.#clock.now();
    const cached: Price[] = [];
    const knownMissing: AssetId[] = [];
    const toFetch: AssetId[] = [];
    for (const asset of new Set(assets)) {
      const entry = this.#cache.get(asset);
      if (entry === undefined || entry.expiresAt <= now) toFetch.push(asset);
      else if (entry.price) cached.push(entry.price);
      else knownMissing.push(asset);
    }
    const outcome = await withFallback({
      registry: this.#registry,
      items: toFetch,
      chainOf: (asset) => parseAssetId(asset).chainId,
      call: async (provider, group) => {
        const report = await provider.getPrices({ assets: group });
        const prices = report.prices.filter((p) => group.includes(p.assetId));
        return { done: prices.map((p) => p.assetId), result: { prices, assets: report.assets } };
      },
    });
    const fresh = outcome.results.flatMap((r) => r.result.prices);
    for (const price of fresh) this.#cache.set(price.assetId, { price, expiresAt: now + this.#ttlMs });
    const missing = outcome.failed.map((f) => f.item);
    // Negative cache only for real "no price" answers: after an outage, try again at the next call.
    for (const failure of outcome.failed) {
      if (failure.answered) this.#cache.set(failure.item, { price: undefined, expiresAt: now + this.#missTtlMs });
    }
    return {
      prices: [...cached, ...fresh],
      assets: outcome.results.flatMap((r) => r.result.assets),
      missing: [...knownMissing, ...missing],
    };
  }
}
