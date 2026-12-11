import type {
  AssetId,
  AssetInfo,
  Balance,
  ChainFailure,
  ChainId,
  DecimalString,
  Position,
  Price,
  WalletAddress,
} from '@defigents/core';
import type { WalletRef } from '@defigents/db';

export type { WalletRef } from '@defigents/db';

export interface WalletRecord {
  readonly ref: WalletRef;
  readonly wallet: WalletAddress;
  readonly chainsCheckedAt: Date | undefined;
  /** Read for a managed wallet of Agents (ADR 0039): its funds move between networks. */
  readonly managed: boolean;
}

/** Holdings of each chain, in base units, without the zero ones. */
export type ChainHoldings = ReadonlyMap<ChainId, ReadonlyMap<AssetId, bigint>>;

export interface Snapshot {
  readonly ts: Date;
  readonly balances: readonly Balance[];
  readonly covered: readonly ChainId[];
  readonly failed: readonly ChainFailure[];
  readonly sources: Readonly<Partial<Record<ChainId, string>>>;
}

/**
 * What the jobs need from storage. The Postgres implementation runs every tenant access inside
 * `withTenant` (ADR 0004); tests use an in-memory one.
 */
export interface PortfolioStore {
  listWalletRefs(): Promise<WalletRef[]>;
  loadWallet(ref: WalletRef): Promise<WalletRecord | undefined>;
  activeChains(ref: WalletRef): Promise<ChainId[]>;
  /** Adds newly active chains (never removes: a chain once used stays relevant) and stamps the check. */
  saveDiscovery(
    ref: WalletRef,
    active: readonly { chainId: ChainId; source: string }[],
    checkedAt: Date,
  ): Promise<void>;
  /**
   * The holdings of the latest snapshot that read each chain (a chain whose read failed keeps the
   * values of the one before), over the last month.
   */
  latestHoldings(ref: WalletRef): Promise<ChainHoldings>;
  saveSnapshot(ref: WalletRef, snapshot: Snapshot): Promise<void>;
  /** Global: merges metadata from any provider. */
  saveAssets(assets: readonly AssetInfo[]): Promise<void>;
  /** Global: assets nobody judged yet (spam unknown), for the heuristic sweep. */
  unjudgedAssets(limit: number): Promise<AssetInfo[]>;
  /** Global: non-spam assets seen since `since`, to be priced. */
  assetsToPrice(since: Date): Promise<AssetId[]>;
  /** Global: coins held on an exchange, priced, still without a logo (Fase 8a). */
  exchangeCoinsToDescribe(): Promise<{ assetId: AssetId; symbol: string; usd: DecimalString }[]>;
  /** Global: non-spam ERC-20 tokens known on a chain, read by the RPC fallback. */
  knownTokens(chain: ChainId, limit: number): Promise<AssetId[]>;
  savePrices(prices: readonly Price[]): Promise<void>;
  /** Replaces the positions of the wallet on the chains read (Fase 3). */
  savePositions(
    ref: WalletRef,
    read: readonly ChainId[],
    positions: readonly Position[],
    source: string,
  ): Promise<void>;
}
