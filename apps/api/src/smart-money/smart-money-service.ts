import {
  FOLLOWED_LIMIT,
  type discoverQuery,
  type movesQuery,
  type storiesQuery,
  type DiscoverResponse,
  type DiscoverTrader,
  type FollowBody,
  type FollowedListResponse,
  type FollowedWalletView,
  type MembershipRole,
  type MovesResponse,
  type StoriesResponse,
  type StoryView,
  type TraderResponse,
  type UpdateFollowedBody,
} from '@defigents/api-contract';
import {
  buildStories,
  compareDecimals,
  decimal,
  summarizeStories,
  sumDecimals,
  type DecimalString,
  type Story,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { TraderAccountResult } from '@defigents/jobs';
import type { z } from 'zod';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, NotFoundError } from '../errors.ts';
import {
  STORY_EVENTS_MAX,
  type CandidateRow,
  type EventRow,
  type FollowedRow,
  type PerpPositionRow,
  type SmartMoneyListRow,
  type SmartMoneyRepository,
  type TrackedRow,
} from './smart-money-repository.ts';
import {
  analysisView,
  chainList,
  curvesView,
  followedView,
  labelView,
  leaderboardView,
  moveView,
  positionView,
  vaultView,
} from './smart-money-views.ts';
import { positionKey, recordedMove, storyView, summaryView, type StoryContext } from './story-views.ts';

const WRITERS = new Set<MembershipRole>(['owner', 'admin']);
/** Traders shown by a Discover lens. */
const DISCOVER_LIMIT = 50;
/** A page of stories covers this many days of moves. */
const STORY_PAGE_MS = 3 * 86_400_000;
/** The summary on top of the feed: the last day. */
const SUMMARY_MS = 86_400_000;
/**
 * A page whose three days hold no story to show (only small moves, with "what matters") reads the
 * three days before the next older move, up to this many times: "Load older" never comes back empty.
 */
const STORY_READS_MAX = 10;

export interface SmartMoneyDeps {
  readonly repository: SmartMoneyRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  readonly assetMeta: (
    ids: readonly string[],
  ) => Promise<Map<string, { symbol: string | null; logoUrl: string | null }>>;
  readonly chainNames: () => Promise<Map<string, string>>;
  /** A trader's Hyperliquid account read now by the worker; undefined when it could not be read. */
  readonly traderAccount: (address: string) => Promise<TraderAccountResult | undefined>;
  /** Asks the worker to read a newly followed address now (best effort). */
  readonly kickoff: () => Promise<void>;
  /** Injected in tests. */
  readonly now?: (() => Date) | undefined;
}

/**
 * A page that hit the read cap starts just after its oldest instant, so the next page reads that
 * instant whole.
 */
function pageStart(rows: readonly EventRow[], from: Date): { rows: readonly EventRow[]; from: Date } {
  const oldest = rows[0];
  if (rows.length < STORY_EVENTS_MAX || oldest === undefined) return { rows, from };
  const start = new Date(oldest.ts.getTime() + 1);
  const kept = rows.filter((r) => r.ts >= start);
  return kept.length === 0 ? { rows, from } : { rows: kept, from: start };
}

/** Each trader's money: Hyperliquid account plus EVM tokens, when either is known. */
function accountValues(
  tracked: ReadonlyMap<string, TrackedRow>,
  evmTotals: ReadonlyMap<string, string>,
): Map<string, DecimalString> {
  const accounts = new Map<string, DecimalString>();
  for (const address of new Set([...tracked.keys(), ...evmTotals.keys()])) {
    const parts = [tracked.get(address)?.perpAccountValue, evmTotals.get(address)].flatMap((v) =>
      v ? [decimal(v)] : [],
    );
    if (parts.length > 0) accounts.set(address, sumDecimals(parts));
  }
  return accounts;
}

function storyAssets(stories: readonly Story[]): string[] {
  return [...new Set(stories.flatMap((s) => (s.type === 'perp' ? [s.asset] : s.legs.map((l) => l.asset))))];
}

function positionMap(positions: readonly PerpPositionRow[]): Map<string, PerpPositionRow> {
  return new Map(positions.map((p) => [positionKey(p.address, p.asset), p]));
}

function discoverTrader(
  candidate: CandidateRow | undefined,
  smartMoney: SmartMoneyListRow | undefined,
  followed: ReadonlyMap<string, FollowedRow>,
  address: string,
): DiscoverTrader {
  return {
    address,
    displayName: candidate?.displayName ?? null,
    leaderboard: candidate ? leaderboardView(candidate) : null,
    analysis: candidate ? analysisView(candidate) : null,
    smartMoney: smartMoney ? labelView(smartMoney) : null,
    vault: candidate ? vaultView(candidate) : null,
    followedId: followed.get(address)?.id ?? null,
  };
}

function liveAccount(account: TraderAccountResult): NonNullable<TraderResponse['perp']> {
  return {
    accountValue: account.accountValue,
    positions: account.positions
      .map(positionView)
      .sort((a, b) => compareDecimals(decimal(b.valueUsd), decimal(a.valueUsd))),
    curves: curvesView(account.curves),
    updatedAt: new Date().toISOString(),
    live: true,
  };
}

/**
 * Smart money of a workspace (ADR 0032): any member discovers traders and reads the followed
 * wallets and their moves; owners and admins follow, rename and stop following. Following a public
 * address moves no money: no passkey check.
 */
export class SmartMoneyService {
  readonly #deps: SmartMoneyDeps;

  constructor(deps: SmartMoneyDeps) {
    this.#deps = deps;
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can change followed wallets');
    return { tenantId, userId: session.userId };
  }

  async #followedByAddress(ctx: TenantContext): Promise<Map<string, FollowedRow>> {
    return new Map((await this.#deps.repository.followed(ctx)).map((f) => [f.address, f]));
  }

  async discover(
    session: SessionContext,
    tenantId: string,
    query: z.output<typeof discoverQuery>,
  ): Promise<DiscoverResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const repo = this.#deps.repository;
    const [followed, counts, hasLists] = await Promise.all([
      this.#followedByAddress(ctx),
      repo.candidateCounts(),
      repo.hasSmartMoneyLists(),
    ]);
    let traders: DiscoverTrader[];
    if (query.lens === 'nansen') {
      const list = await repo.smartMoneyList(query.scope, DISCOVER_LIMIT);
      const candidates = await repo.candidatesOf(list.map((r) => r.address));
      traders = list.map((r) => discoverTrader(candidates.get(r.address), r, followed, r.address));
    } else {
      const rows = await repo.candidates({ ...query, lens: query.lens }, DISCOVER_LIMIT);
      const labels = await repo.smartMoneyOf(rows.map((r) => r.address));
      traders = rows.map((r) => discoverTrader(r, labels.get(r.address)?.[0], followed, r.address));
    }
    return {
      lens: query.lens,
      traders,
      listedAt: counts.listedAt?.toISOString() ?? null,
      candidates: counts.candidates,
      analyzed: counts.analyzed,
      smartMoneyLists: hasLists,
    };
  }

  async list(session: SessionContext, tenantId: string): Promise<FollowedListResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const rows = await this.#deps.repository.followed(ctx);
    return { wallets: await this.#views(rows), limit: FOLLOWED_LIMIT };
  }

  async #views(rows: readonly FollowedRow[]): Promise<FollowedWalletView[]> {
    const repo = this.#deps.repository;
    const addresses = rows.map((r) => r.address);
    const [tracked, positions, evmTotals, syncErrors, chainNames] = await Promise.all([
      repo.tracked(addresses),
      repo.positions(addresses),
      repo.evmTotals(addresses),
      repo.syncErrors(addresses),
      this.#deps.chainNames(),
    ]);
    return rows.map((row) =>
      followedView(row, {
        tracked: tracked.get(row.address),
        positions: positions.filter((p) => p.address === row.address),
        evmValue: evmTotals.get(row.address),
        syncError: syncErrors.get(row.address),
        chainNames,
      }),
    );
  }

  async follow(session: SessionContext, tenantId: string, body: FollowBody): Promise<FollowedWalletView> {
    const ctx = await this.#access(session, tenantId, true);
    const row = await this.#deps.repository.follow(
      ctx,
      {
        address: body.address,
        label: body.label,
        note: body.note === undefined || body.note === '' ? null : body.note,
      },
      FOLLOWED_LIMIT,
    );
    await this.#deps.kickoff().catch(() => undefined);
    const [view] = await this.#views([row]);
    if (!view) throw new Error('followed wallet view missing');
    return view;
  }

  async update(
    session: SessionContext,
    tenantId: string,
    id: string,
    body: UpdateFollowedBody,
  ): Promise<FollowedWalletView> {
    const ctx = await this.#access(session, tenantId, true);
    const row = await this.#deps.repository.update(ctx, id, {
      ...(body.label === undefined ? {} : { label: body.label }),
      ...(body.note === undefined ? {} : { note: body.note === '' ? null : body.note }),
    });
    const [view] = await this.#views([row]);
    if (!view) throw new Error('followed wallet view missing');
    return view;
  }

  async unfollow(session: SessionContext, tenantId: string, id: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    await this.#deps.repository.unfollow(ctx, id);
  }

  async moves(session: SessionContext, tenantId: string, query: z.output<typeof movesQuery>): Promise<MovesResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const followed = await this.#followedByAddress(ctx);
    const addresses = [...followed.values()]
      .filter((f) => query.followedId === undefined || f.id === query.followedId)
      .map((f) => f.address);
    const rows = await this.#deps.repository.moves({
      addresses,
      source: query.source,
      kind: query.kind,
      minValue: query.minValue,
      before: query.before === undefined ? undefined : new Date(query.before),
      limit: query.limit,
    });
    const page = rows.slice(0, query.limit);
    const [assets, chainNames] = await Promise.all([
      this.#deps.assetMeta([...new Set(page.map((r) => r.asset))]),
      this.#deps.chainNames(),
    ]);
    const moves = page.flatMap((r) => moveView(r, { followed, assets, chainNames }) ?? []);
    const last = page.at(-1);
    return { moves, nextBefore: rows.length > query.limit && last ? last.ts.toISOString() : null };
  }

  /**
   * The feed told as stories (ADR 0033): three days per page, with the summary of the last day on
   * the first page.
   */
  async stories(
    session: SessionContext,
    tenantId: string,
    query: z.output<typeof storiesQuery>,
  ): Promise<StoriesResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const followed = await this.#followedByAddress(ctx);
    const addresses = [...followed.values()]
      .filter((f) => query.followedId === undefined || f.id === query.followedId)
      .map((f) => f.address);
    const now = query.before === undefined ? (this.#deps.now?.() ?? new Date()) : new Date(query.before);
    const repo = this.#deps.repository;
    const [tracked, evmTotals, positions, chainNames] = await Promise.all([
      repo.tracked(addresses),
      repo.evmTotals(addresses),
      repo.positions(addresses),
      this.#deps.chainNames(),
    ]);
    const base = {
      followed,
      chainNames,
      accounts: accountValues(tracked, evmTotals),
      positions: positionMap(positions),
    };
    const views: StoryView[] = [];
    let first: { stories: Story[]; context: StoryContext } | undefined;
    let to = now;
    let from = now;
    let older: Date | undefined;
    for (let read = 0; read < STORY_READS_MAX; read++) {
      const page = await this.#storyPage(addresses, query.source, to);
      const context: StoryContext = { ...base, assets: await this.#deps.assetMeta(storyAssets(page.stories)) };
      first ??= { stories: page.stories, context };
      views.push(
        ...page.stories.flatMap((s) => storyView(s, context) ?? []).filter((v) => !query.notable || v.notable),
      );
      from = page.from;
      older = page.older;
      if (views.length > 0 || older === undefined) break;
      to = new Date(older.getTime() + 1);
    }
    const since = new Date(now.getTime() - SUMMARY_MS);
    return {
      stories: views,
      summary:
        query.before === undefined && first
          ? summaryView(summarizeStories(first.stories.filter((s) => s.end >= since)), since, first.context)
          : null,
      nextBefore: older ? new Date(older.getTime() + 1).toISOString() : null,
      from: from.toISOString(),
    };
  }

  /** Three days of moves before `to` told as stories, and the instant of the next older move. */
  async #storyPage(
    addresses: readonly string[],
    source: z.output<typeof storiesQuery>['source'],
    to: Date,
  ): Promise<{ stories: Story[]; from: Date; older: Date | undefined }> {
    const repo = this.#deps.repository;
    const start = new Date(to.getTime() - STORY_PAGE_MS);
    const rows = await repo.eventsBetween({ addresses, source, from: start, to });
    const page = pageStart(rows, start);
    const older = await repo.latestEventBefore(addresses, source, page.from);
    return {
      stories: buildStories(page.rows.flatMap((r) => recordedMove(r) ?? [])),
      from: page.from,
      older: older ?? undefined,
    };
  }

  async trader(session: SessionContext, tenantId: string, address: string): Promise<TraderResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const repo = this.#deps.repository;
    const followed = (await this.#followedByAddress(ctx)).get(address);
    const [candidates, labels] = await Promise.all([repo.candidatesOf([address]), repo.smartMoneyOf([address])]);
    const candidate = candidates.get(address);
    const base = {
      address,
      followed: followed
        ? { id: followed.id, label: followed.label, note: followed.note, createdAt: followed.createdAt.toISOString() }
        : null,
      displayName: candidate?.displayName ?? null,
      leaderboard: candidate ? leaderboardView(candidate) : null,
      analysis: candidate ? analysisView(candidate) : null,
      smartMoney: (labels.get(address) ?? []).map(labelView),
      vault: candidate ? vaultView(candidate) : null,
    };
    if (!followed) {
      const account = await this.#deps.traderAccount(address);
      return { ...base, perp: account ? liveAccount(account) : null, evm: null, error: null };
    }
    return { ...base, ...(await this.#followedDetail(address)) };
  }

  /** What is stored about a followed address: its Hyperliquid account and its EVM tokens. */
  async #followedDetail(address: string): Promise<Pick<TraderResponse, 'perp' | 'evm' | 'error'>> {
    const repo = this.#deps.repository;
    const [tracked, positions, balances, syncErrors, chainNames] = await Promise.all([
      repo.tracked([address]),
      repo.positions([address]),
      repo.balances(address),
      repo.syncErrors([address]),
      this.#deps.chainNames(),
    ]);
    const state = tracked.get(address);
    const assets = await this.#deps.assetMeta(balances.map((b) => b.asset));
    const perp =
      state?.positionsAt && state.perpAccountValue !== null
        ? {
            accountValue: state.perpAccountValue,
            positions: positions.map(positionView),
            curves: curvesView(state.perpCurves),
            updatedAt: state.positionsAt.toISOString(),
            live: false,
          }
        : null;
    const total = sumDecimals(balances.flatMap((b) => (b.valueUsd === null ? [] : [decimal(b.valueUsd)])));
    return {
      perp,
      evm: {
        chains: chainList(state?.evmChains ?? null, chainNames),
        balances: balances.map((b) => ({
          chainId: b.chainId,
          chainName: chainNames.get(b.chainId) ?? b.chainId,
          asset: b.asset,
          symbol: assets.get(b.asset)?.symbol ?? null,
          logoUrl: assets.get(b.asset)?.logoUrl ?? null,
          quantity: b.quantity,
          priceUsd: b.priceUsd,
          valueUsd: b.valueUsd,
        })),
        valueUsd: total,
        updatedAt: state?.balancesAt?.toISOString() ?? null,
      },
      error: state?.perpError ?? state?.evmError ?? syncErrors.get(address) ?? null,
    };
  }
}
