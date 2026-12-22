import type { AccountSize, DiscoverSort, MoveKind, MoveSource } from '@defigents/api-contract';
import { databaseError, recordAudit, schema, withTenant, type Database, type TenantContext } from '@defigents/db';
import { HIDDEN_TRADER_STYLES } from '@defigents/core';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  max,
  notInArray,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { AlreadyFollowedError, FollowLimitError, NotFoundError } from '../errors.ts';

const {
  followedWallets,
  smartMoneyLists,
  trackedAddresses,
  trackedBalances,
  trackedEvents,
  trackedPerpPositions,
  trackedSync,
  traderCandidates,
} = schema;

const UNIQUE_VIOLATION = '23505';
/** Raised by the trigger that keeps a workspace within its followed wallets (migration 0060). */
const PROGRAM_LIMIT_EXCEEDED = '54000';
const HYPERLIQUID = 'venue:hyperliquid';
const SMALL_ACCOUNT = '100000';
const LARGE_ACCOUNT = '1000000';

export type FollowedRow = typeof followedWallets.$inferSelect;
export type TrackedRow = typeof trackedAddresses.$inferSelect;
export type PerpPositionRow = typeof trackedPerpPositions.$inferSelect;
export type CandidateRow = typeof traderCandidates.$inferSelect;
export type SmartMoneyListRow = typeof smartMoneyLists.$inferSelect;
export type BalanceRow = typeof trackedBalances.$inferSelect;
export type EventRow = typeof trackedEvents.$inferSelect;

export interface CandidateFilter {
  readonly sort: DiscoverSort;
  /** Only the traders Nansen labels smart money on Hyperliquid. */
  readonly nansen: boolean;
  readonly vaults: boolean;
  readonly style?: string | undefined;
  readonly direction?: string | undefined;
  readonly size: AccountSize;
  readonly showAll: boolean;
}

export interface MoveFilter {
  readonly addresses: readonly string[];
  readonly source: MoveSource;
  readonly kind?: MoveKind | undefined;
  readonly minValue?: string | undefined;
  readonly before?: Date | undefined;
  readonly limit: number;
}

export interface EventWindow {
  readonly addresses: readonly string[];
  readonly source: MoveSource;
  /** From (included) and to (excluded). */
  readonly from: Date;
  readonly to: Date;
}

/** A page of stories never reads more moves than this (a whale's busy week fits). */
export const STORY_EVENTS_MAX = 20_000;

export interface CandidateCounts {
  readonly candidates: number;
  readonly analyzed: number;
  readonly listedAt: Date | null;
}

function sizeCondition(size: AccountSize): SQL | undefined {
  const value = traderCandidates.accountValue;
  if (size === 'small') return lt(value, SMALL_ACCOUNT);
  if (size === 'medium') return and(gte(value, SMALL_ACCOUNT), lt(value, LARGE_ACCOUNT));
  if (size === 'large') return gte(value, LARGE_ACCOUNT);
  return undefined;
}

/** The steady ranking needs the analysis; the month's only the leaderboard. */
function sortCondition(sort: DiscoverSort): SQL | undefined {
  return sort === 'steady' ? isNotNull(traderCandidates.positiveFortnights) : undefined;
}

function nansenCondition(nansen: boolean): SQL | undefined {
  if (!nansen) return undefined;
  const { address, scope } = smartMoneyLists;
  return sql`${traderCandidates.address} IN (SELECT ${address} FROM ${smartMoneyLists} WHERE ${scope} = 'hyperliquid')`;
}

/**
 * Bots, market makers and the rest are hidden unless asked for; never vaults, which are few and
 * often run by bots that their depositors chose.
 */
function styleCondition(filter: CandidateFilter): SQL | undefined {
  if (filter.style !== undefined) return eq(traderCandidates.style, filter.style);
  if (filter.showAll) return undefined;
  const { style, vaultName } = traderCandidates;
  return or(isNull(style), notInArray(style, [...HIDDEN_TRADER_STYLES]), isNotNull(vaultName));
}

function sortOrder(sort: DiscoverSort): SQL[] {
  if (sort === 'steady') {
    return [
      desc(traderCandidates.positiveFortnights),
      sql`${traderCandidates.maxDrawdown} ASC NULLS LAST`,
      sql`${traderCandidates.return90d} DESC NULLS LAST`,
    ];
  }
  return [desc(traderCandidates.pnlMonth)];
}

function candidateConditions(filter: CandidateFilter): (SQL | undefined)[] {
  const { direction } = traderCandidates;
  return [
    sortCondition(filter.sort),
    nansenCondition(filter.nansen),
    filter.vaults ? isNotNull(traderCandidates.vaultName) : undefined,
    styleCondition(filter),
    filter.direction === undefined ? undefined : eq(direction, filter.direction),
    sizeCondition(filter.size),
  ];
}

function sourceCondition(source: MoveSource): SQL | undefined {
  if (source === 'hyperliquid') return eq(trackedEvents.source, HYPERLIQUID);
  if (source === 'evm') return like(trackedEvents.source, 'eip155:%');
  return undefined;
}

/**
 * Smart money reads (ADR 0032): the workspace's followed wallets go through `withTenant` (RLS);
 * what is read about addresses is global, readable by the app role, and only ever asked for the
 * addresses the workspace follows (or the public candidates and lists).
 */
export class SmartMoneyRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  followed(ctx: TenantContext): Promise<FollowedRow[]> {
    return withTenant(this.#db, ctx, (tx) => tx.select().from(followedWallets).orderBy(asc(followedWallets.createdAt)));
  }

  async follow(
    ctx: TenantContext,
    values: { address: string; label: string; note: string | null },
    limit: number,
  ): Promise<FollowedRow> {
    try {
      return await withTenant(this.#db, ctx, async (tx) => {
        const [row] = await tx
          .insert(followedWallets)
          .values({ tenantId: ctx.tenantId, ...values })
          .returning();
        if (!row) throw new Error('followed wallet insert returned no row');
        await recordAudit(tx, ctx, { action: 'smart-money.followed', target: row.id, data: { label: row.label } });
        return row;
      });
    } catch (error) {
      const code = databaseError(error)?.code;
      if (code === UNIQUE_VIOLATION) throw new AlreadyFollowedError();
      if (code === PROGRAM_LIMIT_EXCEEDED) throw new FollowLimitError(limit);
      throw error;
    }
  }

  update(ctx: TenantContext, id: string, values: { label?: string; note?: string | null }): Promise<FollowedRow> {
    return withTenant(this.#db, ctx, async (tx) => {
      const [row] = await tx.update(followedWallets).set(values).where(eq(followedWallets.id, id)).returning();
      if (!row) throw new NotFoundError('Followed wallet not found');
      await recordAudit(tx, ctx, { action: 'smart-money.renamed', target: id, data: { label: row.label } });
      return row;
    });
  }

  async unfollow(ctx: TenantContext, id: string): Promise<void> {
    await withTenant(this.#db, ctx, async (tx) => {
      const [gone] = await tx
        .delete(followedWallets)
        .where(eq(followedWallets.id, id))
        .returning({ label: followedWallets.label });
      if (!gone) throw new NotFoundError('Followed wallet not found');
      await recordAudit(tx, ctx, { action: 'smart-money.unfollowed', target: id, data: { label: gone.label } });
    });
  }

  async tracked(addresses: readonly string[]): Promise<Map<string, TrackedRow>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db
      .select()
      .from(trackedAddresses)
      .where(inArray(trackedAddresses.address, [...addresses]));
    return new Map(rows.map((r) => [r.address, r]));
  }

  async positions(addresses: readonly string[]): Promise<PerpPositionRow[]> {
    if (addresses.length === 0) return [];
    return this.#db
      .select()
      .from(trackedPerpPositions)
      .where(inArray(trackedPerpPositions.address, [...addresses]))
      .orderBy(desc(trackedPerpPositions.value));
  }

  /** Value of each address's EVM tokens, and when they were last read. */
  async evmTotals(addresses: readonly string[]): Promise<Map<string, string>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db
      .select({ address: trackedBalances.address, value: sum(trackedBalances.valueUsd) })
      .from(trackedBalances)
      .where(inArray(trackedBalances.address, [...addresses]))
      .groupBy(trackedBalances.address);
    return new Map(rows.map((r) => [r.address, r.value ?? '0']));
  }

  /** The last failure of an EVM history step, per address, on the chains still read. */
  async syncErrors(addresses: readonly string[]): Promise<Map<string, string>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db
      .select({ address: trackedSync.address, error: trackedSync.lastError })
      .from(trackedSync)
      .innerJoin(
        trackedAddresses,
        and(
          eq(trackedAddresses.address, trackedSync.address),
          sql`${trackedSync.chainId} = ANY(${trackedAddresses.evmChains})`,
        ),
      )
      .where(and(inArray(trackedSync.address, [...addresses]), isNotNull(trackedSync.lastError)))
      .orderBy(desc(trackedSync.updatedAt));
    const errors = new Map<string, string>();
    for (const r of rows) if (r.error !== null && !errors.has(r.address)) errors.set(r.address, r.error);
    return errors;
  }

  balances(address: string): Promise<BalanceRow[]> {
    return this.#db
      .select()
      .from(trackedBalances)
      .where(eq(trackedBalances.address, address))
      .orderBy(sql`${trackedBalances.valueUsd} DESC NULLS LAST`);
  }

  /** Newest first, one more than the limit (to know whether there is a next page). */
  async moves(filter: MoveFilter): Promise<EventRow[]> {
    if (filter.addresses.length === 0) return [];
    return this.#db
      .select()
      .from(trackedEvents)
      .where(
        and(
          inArray(trackedEvents.address, [...filter.addresses]),
          sourceCondition(filter.source),
          filter.kind === undefined ? undefined : eq(trackedEvents.kind, filter.kind),
          filter.minValue === undefined ? undefined : gte(trackedEvents.valueUsd, filter.minValue),
          filter.before === undefined ? undefined : lt(trackedEvents.ts, filter.before),
        ),
      )
      .orderBy(desc(trackedEvents.ts), asc(trackedEvents.ref))
      .limit(filter.limit + 1);
  }

  /**
   * The moves of a time window, oldest first: what the stories of a page are told from. Past
   * `STORY_EVENTS_MAX` the newest are kept.
   */
  async eventsBetween(window: EventWindow): Promise<EventRow[]> {
    if (window.addresses.length === 0) return [];
    const rows = await this.#db
      .select()
      .from(trackedEvents)
      .where(
        and(
          inArray(trackedEvents.address, [...window.addresses]),
          sourceCondition(window.source),
          gte(trackedEvents.ts, window.from),
          lt(trackedEvents.ts, window.to),
        ),
      )
      .orderBy(desc(trackedEvents.ts), desc(trackedEvents.ref))
      .limit(STORY_EVENTS_MAX);
    return rows.toReversed();
  }

  /** When the newest move before `before` happened: where the next page starts; null when none. */
  async latestEventBefore(addresses: readonly string[], source: MoveSource, before: Date): Promise<Date | null> {
    if (addresses.length === 0) return null;
    const [row] = await this.#db
      .select({ ts: trackedEvents.ts })
      .from(trackedEvents)
      .where(and(inArray(trackedEvents.address, [...addresses]), sourceCondition(source), lt(trackedEvents.ts, before)))
      .orderBy(desc(trackedEvents.ts))
      .limit(1);
    return row?.ts ?? null;
  }

  candidates(filter: CandidateFilter, limit: number): Promise<CandidateRow[]> {
    return this.#db
      .select()
      .from(traderCandidates)
      .where(and(...candidateConditions(filter)))
      .orderBy(...sortOrder(filter.sort))
      .limit(limit);
  }

  async candidatesOf(addresses: readonly string[]): Promise<Map<string, CandidateRow>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db
      .select()
      .from(traderCandidates)
      .where(inArray(traderCandidates.address, [...addresses]));
    return new Map(rows.map((r) => [r.address, r]));
  }

  async candidateCounts(): Promise<CandidateCounts> {
    const [row] = await this.#db
      .select({
        candidates: count(),
        analyzed: count(traderCandidates.positiveFortnights),
        listedAt: max(traderCandidates.listedAt),
      })
      .from(traderCandidates);
    return { candidates: row?.candidates ?? 0, analyzed: row?.analyzed ?? 0, listedAt: row?.listedAt ?? null };
  }

  /** Each address's first label (lists in source order). */
  async smartMoneyOf(addresses: readonly string[]): Promise<Map<string, SmartMoneyListRow[]>> {
    if (addresses.length === 0) return new Map();
    const rows = await this.#db
      .select()
      .from(smartMoneyLists)
      .where(inArray(smartMoneyLists.address, [...addresses]))
      .orderBy(asc(smartMoneyLists.source), asc(smartMoneyLists.scope));
    const labels = new Map<string, SmartMoneyListRow[]>();
    for (const r of rows) labels.set(r.address, [...(labels.get(r.address) ?? []), r]);
    return labels;
  }

  async hasSmartMoneyLists(): Promise<boolean> {
    const [row] = await this.#db.select({ address: smartMoneyLists.address }).from(smartMoneyLists).limit(1);
    return row !== undefined;
  }
}
