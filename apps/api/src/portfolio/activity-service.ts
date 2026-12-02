import type {
  ActivityItem,
  ActivityKind,
  ActivityMovement,
  ActivityNetworksResponse,
  ActivityResponse,
  MembershipRole,
} from '@defigents/api-contract';
import { formatUnits, looksLikeSpam } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { ActivityRepository, ActivityRow, AssetMetaRow, MovementRow } from './activity-repository.ts';

export interface ActivityOptions {
  readonly walletId?: string | undefined;
  readonly chainId?: string | undefined;
  readonly assetIds?: readonly string[] | undefined;
  readonly before?: string | undefined;
  readonly limit: number;
  readonly includeSpam: boolean;
  readonly includeDust: boolean;
}

export interface ActivityServiceDeps {
  activity: ActivityRepository;
  membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  walletLabels: (ctx: TenantContext) => Promise<Map<string, string>>;
}

const KINDS = new Set<string>(['send', 'receive', 'swap', 'contract', 'failed']);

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

function movementOf(row: MovementRow, meta: ReadonlyMap<string, AssetMetaRow>): ActivityMovement {
  const asset = meta.get(row.assetId);
  return {
    assetId: row.assetId,
    symbol: asset?.symbol ?? null,
    name: asset?.name ?? null,
    logoUrl: asset?.logoUrl ?? null,
    amount: exactAmount(row.delta, asset?.decimals),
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
    fee: feeAmount === null ? null : { amount: feeAmount, symbol: feeAsset?.symbol ?? null },
    counterparty: row.counterparty,
    complete: row.complete,
    movements: movements
      .filter((m) => key(m) === key(row))
      .map((m) => movementOf(m, meta))
      .sort((a, b) => outFirst(a) - outFirst(b)),
  };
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

/** Transaction history of a workspace or of one wallet (Fase 4, ADR 0017). Read-only, any member. */
export class ActivityService {
  readonly #deps: ActivityServiceDeps;

  constructor(deps: ActivityServiceDeps) {
    this.#deps = deps;
  }

  /** Any member; a wallet of another workspace is not found. */
  async #scope(session: SessionContext, tenantId: string, walletId: string | undefined): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    const ctx: TenantContext = { tenantId, userId: session.userId };
    if (walletId !== undefined && !(await this.#deps.walletLabels(ctx)).has(walletId)) {
      throw new NotFoundError('Wallet not found');
    }
    return ctx;
  }

  /** Networks with transactions to list, whatever page is shown (the Activity filter). */
  async networks(
    session: SessionContext,
    tenantId: string,
    walletId: string | undefined,
  ): Promise<ActivityNetworksResponse> {
    const ctx = await this.#scope(session, tenantId, walletId);
    return { networks: await this.#deps.activity.networks(ctx, walletId) };
  }

  async list(session: SessionContext, tenantId: string, options: ActivityOptions): Promise<ActivityResponse> {
    const ctx = await this.#scope(session, tenantId, options.walletId);
    const repo = this.#deps.activity;
    const rows = await repo.page(ctx, {
      walletId: options.walletId,
      chainId: options.chainId,
      assetIds: options.assetIds,
      before: decodeCursor(options.before),
      limit: options.limit + 1,
      includeSpam: options.includeSpam,
      includeDust: options.includeDust,
    });
    const page = rows.slice(0, options.limit);
    const movements = await repo.movements(ctx, page);
    const assetIds = [...new Set([...movements.map((m) => m.assetId), ...page.map((r) => r.feeAssetId)])];
    const meta = new Map((await repo.assetMeta(assetIds)).map((a) => [a.id, a]));
    const last = page.at(-1);
    const items = page.map((row) => toActivityItem(row, movements, meta));
    return {
      // Assets nobody judged yet are checked here too; the cursor still follows the rows read.
      items: options.includeSpam ? items : items.filter((item) => !isNoise(item, meta)),
      next: rows.length > options.limit && last ? encodeCursor(last) : null,
      syncing: await repo.syncing(ctx, options.walletId),
    };
  }
}
