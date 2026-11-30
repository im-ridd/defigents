import type { AssetId, ChainId } from '../ids/caip.ts';
import type { AssetInfo, Balance, ChainFailure, Price } from './model.ts';
import type { WalletAddress } from './wallet.ts';

/**
 * Capability ports (ADR 0002). The domain asks for WHAT it needs; adapters in other packages
 * implement these interfaces for one provider each, and a registry chooses among them.
 */
export interface Provider {
  /** Stable adapter id, also used as `provenance.source` (e.g. `alchemy-portfolio`). */
  readonly id: string;
}

export interface ChainScopedProvider extends Provider {
  /** Chains the adapter can read; the registry never asks for others. */
  supportsChain(chain: ChainId): boolean;
}

export interface BalanceRequest {
  readonly wallet: WalletAddress;
  readonly chains: readonly ChainId[];
}

/**
 * Every requested chain ends up in exactly one of `covered` (read completely: no balances means
 * the wallet holds nothing there) or `failed`. Balances only refer to covered chains.
 */
export interface BalanceReport {
  readonly balances: readonly Balance[];
  readonly assets: readonly AssetInfo[];
  readonly covered: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
}

export interface BalanceProvider extends ChainScopedProvider {
  getBalances(request: BalanceRequest): Promise<BalanceReport>;
}

export interface ActivityRequest {
  readonly wallet: WalletAddress;
  readonly chains: readonly ChainId[];
}

/** `active` ⊆ `checked`; every requested chain is in `checked` or `failed`. */
export interface ActivityReport {
  readonly active: readonly ChainId[];
  readonly checked: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
}

/** Discovers the chains of a family where a wallet has ever been used. */
export interface ChainActivityProvider extends ChainScopedProvider {
  getActivity(request: ActivityRequest): Promise<ActivityReport>;
}

export interface PriceRequest {
  readonly assets: readonly AssetId[];
}

/** Assets without a price are simply missing from `prices`: the router asks the next provider. */
export interface PriceReport {
  readonly prices: readonly Price[];
  /** Descriptive data the provider returned along with prices, if any. */
  readonly assets: readonly AssetInfo[];
}

export interface PriceProvider extends ChainScopedProvider {
  getPrices(request: PriceRequest): Promise<PriceReport>;
}

/**
 * Resolves the names of a name service (ENS, SNS, TON DNS) to the wallet address they point to
 * (ADR 0016). `undefined` means the name is not registered or points nowhere; provider failures throw.
 */
export interface NameResolver extends Provider {
  /** Family of the addresses this service returns (`eip155` for ENS, `solana` for SNS...). */
  readonly namespace: string;
  supportsName(name: string): boolean;
  resolve(name: string): Promise<string | undefined>;
}

/** Whether an account name exists, for families whose accounts are names (Steem, Hive). */
export interface AccountDirectory extends Provider {
  readonly namespace: string;
  exists(name: string): Promise<boolean>;
}
