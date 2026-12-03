import type { AddManualEntryBody, ManualEntriesResponse, MembershipRole } from '@defigents/api-contract';
import {
  formatUnits,
  MANUAL_COINS,
  manualCoin,
  parseUnits,
  roundDecimal,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { ForbiddenError, InvalidManualEntryError, NotFoundError } from '../errors.ts';
import type { ManualRepository } from './manual-repository.ts';

export interface ManualEntriesDeps {
  readonly entries: ManualRepository;
  readonly membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  readonly latestPrices: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, DecimalString>>;
  /** Asks the worker for the price and the past prices of a coin just entered (best effort). */
  readonly requestPastPrices?: ((tenantId: string) => Promise<void>) | undefined;
  readonly newId: () => string;
  readonly now?: () => Date;
}

const WRITERS = new Set<MembershipRole>(['owner', 'admin']);
/** Entries are dated at noon UTC of the day given: the day's price, whatever the time zone. */
const NOON_MS = 12 * 3_600_000;

/** A day (`2026-03-14`) as the time of its entry, refused when it is not a past or present day. */
function entryTime(day: string, now: Date): Date {
  const time = Date.parse(`${day}T00:00:00Z`) + NOON_MS;
  if (Number.isNaN(time)) throw new InvalidManualEntryError('Invalid date');
  if (time - NOON_MS > now.getTime()) throw new InvalidManualEntryError('The date cannot be in the future');
  // An entry of today is dated now, not later today.
  return new Date(Math.min(time, now.getTime()));
}

/** Holdings entered by hand (Fase 1b, ADR 0022): any member reads, owners and admins change. */
export class ManualEntriesService {
  readonly #deps: ManualEntriesDeps;
  readonly #now: () => Date;

  constructor(deps: ManualEntriesDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async #access(session: SessionContext, tenantId: string, write: boolean): Promise<TenantContext> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    if (write && !WRITERS.has(role)) throw new ForbiddenError('Only owners and admins can change entries');
    return { tenantId, userId: session.userId };
  }

  async list(session: SessionContext, tenantId: string): Promise<ManualEntriesResponse> {
    const ctx = await this.#access(session, tenantId, false);
    const [entries, walletId] = await Promise.all([this.#deps.entries.list(ctx), this.#deps.entries.walletId(ctx)]);
    const prices = await this.#deps.latestPrices([...new Set(entries.map((e) => e.assetId))]);
    return {
      coins: MANUAL_COINS.map((c) => ({ assetId: c.assetId, symbol: c.symbol, name: c.name, chainName: c.chainName })),
      entries: entries.flatMap((entry) => {
        const coin = manualCoin(entry.assetId);
        if (!coin) return [];
        const amount = { raw: entry.raw, decimals: coin.decimals };
        const price = prices.get(entry.assetId);
        return [
          {
            id: entry.id,
            assetId: entry.assetId,
            symbol: coin.symbol,
            name: coin.name,
            amount: formatUnits(amount),
            acquiredAt: entry.acquiredAt.toISOString(),
            valueUsd: price === undefined ? null : roundDecimal(valueOf(amount, price), 2),
          },
        ];
      }),
      walletId: walletId ?? null,
    };
  }

  async add(session: SessionContext, tenantId: string, body: AddManualEntryBody): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    const coin = manualCoin(body.assetId);
    if (!coin) throw new InvalidManualEntryError('This coin cannot be entered by hand');
    let raw: bigint;
    try {
      raw = parseUnits(body.amount, coin.decimals).raw;
    } catch {
      throw new InvalidManualEntryError(`At most ${String(coin.decimals)} decimals for ${coin.symbol}`);
    }
    if (raw <= 0n) throw new InvalidManualEntryError('The amount must be above zero');
    const now = this.#now();
    await this.#deps.entries.add(
      ctx,
      { id: this.#deps.newId(), coin, raw, acquiredAt: entryTime(body.acquiredAt, now) },
      now,
    );
    await this.#deps.requestPastPrices?.(tenantId).catch(() => undefined);
  }

  async remove(session: SessionContext, tenantId: string, entryId: string): Promise<void> {
    const ctx = await this.#access(session, tenantId, true);
    await this.#deps.entries.remove(ctx, entryId, this.#now());
  }
}
