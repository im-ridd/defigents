import type { Amount } from '../amount.ts';
import type { DecimalString } from '../decimal.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';

/** Where a value comes from (ADR 0002): the adapter id and when it was read. */
export interface Provenance {
  readonly source: string;
  readonly fetchedAt: Date;
}

/** Holding of one asset by one wallet on one chain. */
export interface Balance {
  readonly chainId: ChainId;
  readonly assetId: AssetId;
  readonly amount: Amount;
  readonly provenance: Provenance;
}

/**
 * Descriptive data of an asset. Every field is optional: providers know different things
 * (balance providers know decimals, CoinGecko knows logos). `spam` is `undefined` when the
 * provider has no opinion.
 */
export interface AssetInfo {
  readonly assetId: AssetId;
  readonly decimals?: number | undefined;
  readonly symbol?: string | undefined;
  readonly name?: string | undefined;
  readonly logoUrl?: string | undefined;
  readonly spam?: boolean | undefined;
  readonly provenance: Provenance;
}

/** Price of one unit of an asset in USD, as an exact decimal (ADR 0003). */
export interface Price {
  readonly assetId: AssetId;
  readonly usd: DecimalString;
  readonly provenance: Provenance;
}

/** A chain the provider could not read, with a message safe to log (never a key or URL). */
export interface ChainFailure {
  readonly chainId: ChainId;
  readonly reason: string;
}
