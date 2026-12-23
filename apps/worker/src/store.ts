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
  /** The managed wallet behind it, for a wallet of Agents. */
  readonly managedWalletId: string | undefined;
  /** Some discovery found holdings on a chain once (active or dormant now): not a brand new wallet. */
  readonly everHeld: boolean;
}

/** Holdings of each chain, in base units, without the zero ones. */
export type ChainHoldings = ReadonlyMap<ChainId, ReadonlyMap<AssetId, bigint>>;

/** What a discovery found: the chains holding something real, among the chains it could read. */
export interface Discovery {
  readonly active: readonly { chainId: ChainId; source: string }[];
  /** Chains whose holdings were read: a chain whose read failed keeps its state. */
  readonly read: readonly ChainId[];
}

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
  /** The chains read at every snapshot and whose history is kept up: active, not dormant. */
  activeChains(ref: WalletRef): Promise<ChainId[]>;
  /**
   * Saves what a discovery found and stamps the check: chains holding something real become (or
   * stay) active; chains read that hold nothing real become dormant; chains not read stay as they were.
   */
  saveDiscovery(ref: WalletRef, discovery: Discovery, checkedAt: Date): Promise<void>;
  /** Global: the assets among these that a provider or the heuristic judged spam before. */
  knownSpam(assets: readonly AssetId[]): Promise<Set<AssetId>>;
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
    /** Protocols that could not be read: their stored positions stay. */
    unread?: readonly string[],
  ): Promise<void>;
}
