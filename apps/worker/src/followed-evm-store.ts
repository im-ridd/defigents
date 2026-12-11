import {
  parseAssetId,
  traderAddress,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type TraderAddress,
} from '@defigents/core';
import {
  recordEvmError,
  recordEvmMoves,
  saveTrackedBalances,
  saveTrackedChains,
  schema,
  trackedFollowed,
  upsertAssets,
  type Database,
  type EvmMoveRecord,
  type TrackedBalanceRecord,
} from '@defigents/db';
import { and, eq, inArray } from 'drizzle-orm';
import type { StepProgress } from './jobs/step-due.ts';

/** Where the EVM reading of a followed address is. */
export interface FollowedEvmState {
  readonly address: TraderAddress;
  /** First time anyone followed it: the history is not read further back (ADR 0032). */
  readonly since: Date;
  /** Chains where it is active; null before the first check. */
  readonly chains: readonly ChainId[] | null;
  readonly chainsCheckedAt: Date | null;
  /** The history adapter's progress per chain. */
  readonly sync: ReadonlyMap<ChainId, FollowedSync>;
}

/** The history adapter's state on one chain, and when it was read (see `isStepDue`). */
export interface FollowedSync extends StepProgress {
  readonly state: string | null;
}

/** What is stored of an asset: decimals, the spam verdict, the names for the spam heuristic. */
export interface StoredAsset {
  readonly decimals: number | undefined;
  readonly spam: boolean | undefined;
  readonly symbol: string | undefined;
  readonly name: string | undefined;
}

/** What the followed EVM jobs need from storage (ADR 0032); tests use an in-memory one. */
export interface FollowedEvmStore {
  followed(): Promise<FollowedEvmState[]>;
  saveChains(address: TraderAddress, chains: readonly ChainId[]): Promise<void>;
  /** Of the given transaction hashes, those whose moves are stored. */
  knownHashes(address: TraderAddress, chain: ChainId, hashes: readonly string[]): Promise<ReadonlySet<string>>;
  assets(ids: readonly AssetId[]): Promise<ReadonlyMap<AssetId, StoredAsset>>;
  saveAssets(assets: readonly AssetInfo[]): Promise<void>;
  saveMoves(
    address: TraderAddress,
    chain: ChainId,
    moves: readonly EvmMoveRecord[],
    step: { readonly state: string; readonly complete: boolean },
  ): Promise<number>;
  saveBalances(address: TraderAddress, balances: readonly TrackedBalanceRecord[]): Promise<number>;
  /** The balances stored at the last reading: exact quantities per chain and asset. */
  balances(address: TraderAddress): Promise<ReadonlyMap<ChainId, ReadonlyMap<AssetId, string>>>;
  /** A failed reading: of one chain's history, or (chain null) of the chains or the balances. */
  recordError(address: TraderAddress, chain: ChainId | null, error: string): Promise<void>;
}

/** FollowedEvmStore on Postgres: global tables, written through the definer functions. */
export class PostgresFollowedEvmStore implements FollowedEvmStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async followed(): Promise<FollowedEvmState[]> {
    const addresses = await trackedFollowed(this.#db);
    if (addresses.length === 0) return [];
    const { trackedAddresses: t, trackedSync: s } = schema;
    const rows = await this.#db
      .select({ address: t.address, since: t.since, chains: t.evmChains, checkedAt: t.chainsCheckedAt })
      .from(t)
      .where(inArray(t.address, addresses));
    const syncRows = await this.#db
      .select({
        address: s.address,
        chainId: s.chainId,
        state: s.state,
        complete: s.complete,
        syncedAt: s.syncedAt,
        updatedAt: s.updatedAt,
        lastError: s.lastError,
      })
      .from(s)
      .where(inArray(s.address, addresses));
    return rows.map((r) => ({
      address: traderAddress(r.address),
      since: r.since,
      chains: r.chains === null ? null : (r.chains as ChainId[]),
      chainsCheckedAt: r.checkedAt,
      sync: new Map(
        syncRows
          .filter((x) => x.address === r.address)
          .map(
            (x) =>
              [
                x.chainId as ChainId,
                {
                  state: x.state,
                  complete: x.complete,
                  syncedAt: x.syncedAt ?? undefined,
                  updatedAt: x.updatedAt,
                  failing: x.lastError !== null,
                },
              ] as const,
          ),
      ),
    }));
  }

  saveChains(address: TraderAddress, chains: readonly ChainId[]): Promise<void> {
    return saveTrackedChains(this.#db, address, chains);
  }

  async knownHashes(address: TraderAddress, chain: ChainId, hashes: readonly string[]): Promise<ReadonlySet<string>> {
    if (hashes.length === 0) return new Set();
    const { trackedEvents: e } = schema;
    const rows = await this.#db
      .selectDistinct({ hash: e.hash })
      .from(e)
      .where(and(eq(e.address, address), eq(e.source, chain), inArray(e.hash, [...hashes])));
    return new Set(rows.flatMap((r) => (r.hash === null ? [] : [r.hash])));
  }

  async assets(ids: readonly AssetId[]): Promise<ReadonlyMap<AssetId, StoredAsset>> {
    if (ids.length === 0) return new Map();
    const { assets: a } = schema;
    const rows = await this.#db
      .select({ id: a.id, decimals: a.decimals, spam: a.spam, symbol: a.symbol, name: a.name })
      .from(a)
      .where(inArray(a.id, [...ids]));
    return new Map(
      rows.map((r) => [
        r.id as AssetId,
        {
          decimals: r.decimals ?? undefined,
          spam: r.spam ?? undefined,
          symbol: r.symbol ?? undefined,
          name: r.name ?? undefined,
        },
      ]),
    );
  }

  async saveAssets(assets: readonly AssetInfo[]): Promise<void> {
    await upsertAssets(
      this.#db,
      assets.map((a) => ({
        id: a.assetId,
        chainId: parseAssetId(a.assetId).chainId,
        symbol: a.symbol,
        name: a.name,
        decimals: a.decimals,
        logoUrl: a.logoUrl,
        spam: a.spam,
        source: a.provenance.source,
      })),
    );
  }

  saveMoves(
    address: TraderAddress,
    chain: ChainId,
    moves: readonly EvmMoveRecord[],
    step: { readonly state: string; readonly complete: boolean },
  ): Promise<number> {
    return recordEvmMoves(this.#db, address, chain, moves, step);
  }

  saveBalances(address: TraderAddress, balances: readonly TrackedBalanceRecord[]): Promise<number> {
    return saveTrackedBalances(this.#db, address, balances);
  }

  async balances(address: TraderAddress): Promise<ReadonlyMap<ChainId, ReadonlyMap<AssetId, string>>> {
    const { trackedBalances: b } = schema;
    const rows = await this.#db
      .select({ chainId: b.chainId, asset: b.asset, quantity: b.quantity })
      .from(b)
      .where(eq(b.address, address));
    const out = new Map<ChainId, Map<AssetId, string>>();
    for (const r of rows) {
      const chain = out.get(r.chainId as ChainId) ?? new Map<AssetId, string>();
      chain.set(r.asset as AssetId, r.quantity);
      out.set(r.chainId as ChainId, chain);
    }
    return out;
  }

  recordError(address: TraderAddress, chain: ChainId | null, error: string): Promise<void> {
    return recordEvmError(this.#db, address, chain, error);
  }
}
