import {
  activityReward,
  type ActivityCoinsResponse,
  type ActivityItem,
  type ActivityKind,
  type ActivityMovement,
  type ActivityNetworksResponse,
  type ActivityResponse,
  type ActivityReward,
  type MembershipRole,
  type SpamMode,
} from '@defigents/api-contract';
import { amount, formatUnits, looksLikeSpam, type DecimalString } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { coinsMoved } from './activity-coins.ts';
import type { ActivityRepository, ActivityRow, AssetMetaRow, MovementRow } from './activity-repository.ts';
import { inPowerUnit, powerPriceIds } from './power-units.ts';
import { swapResult } from './swap-result.ts';
import { requireWallet, type WalletScope } from './wallet-scope.ts';

export interface ActivityOptions {
  readonly scope: WalletScope;
  readonly chainId?: string | undefined;
  readonly assetIds?: readonly string[] | undefined;
  readonly before?: string | undefined;
  readonly limit: number;
  readonly spam: SpamMode;
  readonly includeDust: boolean;
}

export interface ActivityServiceDeps {
  activity: ActivityRepository;
  membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  walletLabels: (ctx: TenantContext, scope: WalletScope) => Promise<Map<string, string>>;
  /** Today's prices, for Steem/Hive Power shown in SP/HP and for what swaps are worth now. */
  latestPrices: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, DecimalString>>;
}

const KINDS = new Set<string>(['send', 'receive', 'swap', 'contract', 'failed', 'reward', 'stake', 'trade', 'other']);

/** A day's total of rewards is stored as `virtual-<type>-<day>` (Steem/Hive history, as Earn reads it). */
export function rewardOf(row: { kind: string; hash: string }): ActivityReward | null {
  if (row.kind !== 'reward') return null;
  const parsed = activityReward.safeParse(/^virtual-([a-z]+)-\d{4}-\d{2}-\d{2}$/.exec(row.hash)?.[1]);
  return parsed.success ? parsed.data : null;
}

/** Opaque page cursor: the position (time, hash) of the last row shown. */
export function encodeCursor(row: { ts: Date; hash: string }): string {
  return Buffer.from(`${row.ts.toISOString()}|${row.hash}`).toString('base64url');
}

export function decodeCursor(cursor: string | undefined): { ts: Date; hash: string } | undefined {
  if (cursor === undefined) return undefined;
  const [stamp, hash] = Buffer.from(cursor, 'base64url').toString().split('|');
  const ts = new Date(stamp ?? '');
  return hash && !Number.isNaN(ts.getTime()) ? { ts, hash } : undefined;
}

/** Exact signed decimal, or null when the asset's decimals are unknown. */
export function exactAmount(raw: string, decimals: number | null | undefined): string | null {
  if (decimals === null || decimals === undefined) return null;
  return formatUnits({ raw: BigInt(raw), decimals });
}

/** Sort key: movements out of the wallet before movements in. */
const outFirst = (m: ActivityMovement): number => (m.raw.startsWith('-') ? 0 : 1);

const key = (r: { walletId: string; chainId: string; hash: string }): string => `${r.walletId}|${r.chainId}|${r.hash}`;

/** Symbol and amount as shown: Steem/Hive Power in SP/HP at today's ratio, the rest in its own unit. */
function shown(
  row: MovementRow,
  asset: AssetMetaRow | undefined,
  prices: Prices,
): { symbol: string | null; amount: string | null } {
  const decimals = asset?.decimals;
  const power =
    decimals === null || decimals === undefined
      ? undefined
      : inPowerUnit(row.assetId, amount(BigInt(row.delta), decimals), prices);
  return power ?? { symbol: asset?.symbol ?? null, amount: exactAmount(row.delta, decimals) };
}

type Prices = ReadonlyMap<string, DecimalString>;

function movementOf(row: MovementRow, meta: ReadonlyMap<string, AssetMetaRow>, prices: Prices): ActivityMovement {
  const asset = meta.get(row.assetId);
  return {
    assetId: row.assetId,
    ...shown(row, asset, prices),
    name: asset?.name ?? null,
    logoUrl: asset?.logoUrl ?? null,
    raw: row.delta,
    // The stored verdict wins; tokens nobody judged yet get the heuristic (it improves over time).
    spam: asset?.spam ?? looksLikeSpam({ symbol: asset?.symbol, name: asset?.name }),
  };
}

/** One transaction as the API shows it: movements out first, then in. */
export function toActivityItem(
  row: ActivityRow,
  movements: readonly MovementRow[],
  meta: ReadonlyMap<string, AssetMetaRow>,
  prices: Prices = new Map(),
): ActivityItem {
  const feeAsset = meta.get(row.feeAssetId);
  const feeAmount = row.fee === null ? null : exactAmount(row.fee, feeAsset?.decimals);
  return {
    walletId: row.walletId,
    walletLabel: row.walletLabel,
    chainId: row.chainId,
    chainName: row.chainName,
    hash: row.hash,
    block: row.blockNumber.toString(),
    ts: row.ts.toISOString(),
    kind: (KINDS.has(row.kind) ? row.kind : 'contract') as ActivityKind,
    reward: rewardOf(row),
    fee: feeAmount === null ? null : { amount: feeAmount, symbol: feeAsset?.symbol ?? null },
    counterparty: row.counterparty,
    complete: row.complete,
    movements: movements
      .filter((m) => key(m) === key(row))
      .map((m) => movementOf(m, meta, prices))
      .sort((a, b) => outFirst(a) - outFirst(b)),
    swap: null,
  };
}

/** A swap's coins and the moment it was made, for the price each was worth then. */
const SWAP_PRICE_AGE_MS = 3 * 86_400_000;

function tradeMoments(items: readonly ActivityItem[]): { assetId: string; at: Date }[] {
  return items.flatMap((item) =>
    item.kind === 'swap' || item.kind === 'trade'
      ? item.movements.filter((m) => m.raw.startsWith('-')).map((m) => ({ assetId: m.assetId, at: new Date(item.ts) }))
      : [],
  );
}

/**
 * Sent by someone else and moved nothing trusted: scam airdrops, unknown tokens nobody prices,
 * address-poisoning tricks (fake transfers of lookalike tokens).
 */
export function isNoise(item: ActivityItem, meta: ReadonlyMap<string, AssetMetaRow>): boolean {
  return item.fee === null && item.movements.every((m) => !trusted(m, meta.get(m.assetId)));
}

/** The native coin, or a token not judged spam that a price provider knows (fakes are unpriced). */
function trusted(movement: ActivityMovement, asset: AssetMetaRow | undefined): boolean {
  if (movement.assetId.includes('/slip44:')) return true;
  return !movement.spam && asset?.priced === true;
}

/** The heuristic verdict on assets nobody judged yet, applied like the stored one. */
function keepFor(mode: SpamMode, items: ActivityItem[], meta: ReadonlyMap<string, AssetMetaRow>): ActivityItem[] {
  return mode === 'show' ? items : items.filter((item) => !isNoise(item, meta));
}

/** Transaction history of a workspace or of one wallet (Fase 4, ADR 0017). Read-only, any member. */
export class ActivityService {
  readonly #deps: ActivityServiceDeps;

  constructor(deps: ActivityServiceDeps) {
    this.#deps = deps;
  }

  /** Any member; a wallet of another workspace is not found. */
  async #access(session: SessionContext, tenantId: string, scope: WalletScope): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    const ctx: TenantContext = { tenantId, userId: session.userId };
    if ('walletId' in scope) requireWallet(scope, await this.#deps.walletLabels(ctx, scope));
    return ctx;
  }

  /** Networks with transactions to list, whatever page is shown (the Activity filter). */
  async networks(session: SessionContext, tenantId: string, scope: WalletScope): Promise<ActivityNetworksResponse> {
    const ctx = await this.#access(session, tenantId, scope);
    return { networks: await this.#deps.activity.networks(ctx, scope) };
  }

  /** Coins the wallets ever moved, whatever page is shown (the Activity filter). */
  async coins(session: SessionContext, tenantId: string, scope: WalletScope): Promise<ActivityCoinsResponse> {
    const ctx = await this.#access(session, tenantId, scope);
    const ids = await this.#deps.activity.movedAssetIds(ctx, scope);
    const [assets, prices] = await Promise.all([
      this.#deps.activity.assetMeta(ids),
      this.#deps.latestPrices([...new Set([...ids, ...powerPriceIds(ids)])]),
    ]);
    return { coins: coinsMoved(assets, prices) };
  }

  async list(session: SessionContext, tenantId: string, options: ActivityOptions): Promise<ActivityResponse> {
    const ctx = await this.#access(session, tenantId, options.scope);
    const repo = this.#deps.activity;
    const rows = await repo.page(ctx, {
      scope: options.scope,
      chainId: options.chainId,
      assetIds: options.assetIds,
      before: decodeCursor(options.before),
      limit: options.limit + 1,
      spam: options.spam,
      includeDust: options.includeDust,
    });
    const page = rows.slice(0, options.limit);
    const movements = await repo.movements(ctx, page);
    const assetIds = [...new Set([...movements.map((m) => m.assetId), ...page.map((r) => r.feeAssetId)])];
    const [metaRows, prices, syncing] = await Promise.all([
      repo.assetMeta(assetIds),
      this.#deps.latestPrices([...new Set([...assetIds, ...powerPriceIds(assetIds)])]),
      repo.syncing(ctx, options.scope),
    ]);
    const meta = new Map(metaRows.map((a) => [a.id, a]));
    const last = page.at(-1);
    const shown = page.map((row) => toActivityItem(row, movements, meta, prices));
    // Swaps measured today, against what was given had it been kept (and what it was worth then).
    const then = await repo.pricesBefore(tradeMoments(shown), SWAP_PRICE_AGE_MS);
    const items = shown.map((item) => {
      const at = new Date(item.ts).toISOString();
      const before = new Map(
        item.movements.flatMap((m) => {
          const usd = then.get(`${m.assetId}|${at}`);
          return usd === undefined ? [] : [[m.assetId, usd] as const];
        }),
      );
      return { ...item, swap: swapResult(item, prices, before) };
    });
    return {
      // Assets nobody judged yet are checked here too; the cursor still follows the rows read.
      items: keepFor(options.spam, items, meta),
      next: rows.length > options.limit && last ? encodeCursor(last) : null,
      syncing: syncing.length > 0,
      syncingWallets: syncing,
    };
  }
}
