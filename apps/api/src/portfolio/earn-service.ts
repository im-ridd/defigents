import type { EarnResponse, EarnSource, HistoryRange, MembershipRole } from '@defigents/api-contract';
import {
  amount,
  compareDecimals,
  decimal,
  formatUnits,
  roundDecimal,
  sumDecimals,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import type { EarnRepository, RewardRow } from './earn-repository.ts';
import { DELEGATION_TYPE, MECHANISMS, mechanismOf } from './income-sources.ts';
import { inPowerUnit, powerPriceIds } from './power-units.ts';
import { requireWallet, type WalletScope } from './wallet-scope.ts';

const DAY_MS = 86_400_000;
const RANGE_DAYS: Readonly<Record<Exclude<HistoryRange, 'all'>, number>> = {
  '1d': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '1y': 365,
};
const CENTS = 2;

export interface EarnOptions {
  readonly range: HistoryRange;
  readonly scope: WalletScope;
}

export interface EarnServiceDeps {
  earn: EarnRepository;
  membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  walletLabels: (ctx: TenantContext, scope: WalletScope) => Promise<Map<string, string>>;
  latestPrices: (assetIds: readonly string[]) => Promise<Map<string, DecimalString>>;
  chainNames: () => Promise<Map<string, string>>;
  now?: () => Date;
}

/** `virtual-<type>-<day>`: the type of a day's reward total (block 3a). */
export function rewardType(hash: string): string {
  // Chains that report rewards as real transactions (Cosmos claims, ADR 0024) are staking income.
  return hash.startsWith('virtual-') ? (hash.split('-')[1] ?? 'other') : 'staking';
}

interface Source {
  chainId: string;
  type: string;
  counterparty: string | null;
  amounts: Map<string, { delta: bigint; decimals: number | null; symbol: string | null }>;
  values: DecimalString[];
  unvalued: boolean;
}

function rowValue(row: RewardRow): DecimalString | null {
  return row.usd === null || row.decimals === null ? null : valueOf(amount(row.delta, row.decimals), decimal(row.usd));
}

/**
 * The amount as shown: Steem/Hive Power in SP/HP at today's ratio (display only), the others in
 * their own unit.
 */
function shownAmount(
  assetId: string,
  held: { delta: bigint; decimals: number | null; symbol: string | null },
  latest: ReadonlyMap<string, DecimalString>,
): { symbol: string | null; amount: DecimalString } | undefined {
  if (held.decimals === null) return undefined;
  const raw = amount(held.delta, held.decimals);
  return inPowerUnit(assetId, raw, latest) ?? { symbol: held.symbol, amount: decimal(formatUnits(raw)) };
}

/** Totals per day and per (network, type) of reward rows, valued at the price of each day. */
export function summarizeRewards(
  rows: readonly RewardRow[],
  latest: ReadonlyMap<string, DecimalString>,
  chainNames: ReadonlyMap<string, string>,
): Pick<EarnResponse, 'totalUsd' | 'days' | 'sources' | 'byMechanism'> {
  const days = new Map<string, DecimalString[]>();
  const sources = new Map<string, Source>();
  for (const row of rows) {
    const value = rowValue(row);
    if (value !== null) days.set(row.day, [...(days.get(row.day) ?? []), value]);
    const type = rewardType(row.hash);
    const counterparty = type === DELEGATION_TYPE ? row.counterparty : null;
    const key = `${row.chainId}|${type}|${counterparty ?? ''}`;
    const source: Source = sources.get(key) ?? {
      chainId: row.chainId,
      type,
      counterparty,
      amounts: new Map(),
      values: [],
      unvalued: false,
    };
    const held = source.amounts.get(row.assetId) ?? { delta: 0n, decimals: row.decimals, symbol: row.symbol };
    source.amounts.set(row.assetId, { ...held, delta: held.delta + row.delta });
    if (value === null) source.unvalued = true;
    else source.values.push(value);
    sources.set(key, source);
  }
  const cents = (values: readonly DecimalString[]): DecimalString => roundDecimal(sumDecimals(values), CENTS);
  const shown: EarnSource[] = [...sources.values()].map((s) => ({
    mechanism: mechanismOf(s.type),
    chainId: s.chainId,
    chainName: chainNames.get(s.chainId) ?? s.chainId,
    type: s.type,
    counterparty: s.counterparty,
    amounts: [...s.amounts].flatMap(([assetId, held]) => {
      const display = shownAmount(assetId, held, latest);
      return display ? [{ assetId, ...display }] : [];
    }),
    valueUsd: s.values.length === 0 && s.unvalued ? null : cents(s.values),
  }));
  return {
    totalUsd: cents([...days.values()].flat()),
    days: [...days].map(([day, values]) => ({ day, valueUsd: cents(values) })),
    sources: shown.toSorted((a, b) => compareDecimals(decimal(b.valueUsd ?? '0'), decimal(a.valueUsd ?? '0'))),
    byMechanism: MECHANISMS.map((mechanism) => ({
      mechanism,
      valueUsd: cents([...sources.values()].filter((s) => mechanismOf(s.type) === mechanism).flatMap((s) => s.values)),
    })),
  };
}

/**
 * Income of the wallets of a workspace (Fase 3, blocks 3b and 3d): staking rewards, delegation
 * payouts and interest, not content rewards. Read-only, any member.
 */
export class EarnService {
  readonly #deps: EarnServiceDeps;
  readonly #now: () => Date;

  constructor(deps: EarnServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async earn(session: SessionContext, tenantId: string, options: EarnOptions): Promise<EarnResponse> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const { range, scope } = options;
    if ('walletId' in scope) requireWallet(scope, await this.#deps.walletLabels(ctx, scope));
    const now = this.#now();
    const from =
      range === 'all'
        ? ((await this.#deps.earn.firstReward(ctx, scope)) ?? now)
        : new Date(now.getTime() - RANGE_DAYS[range] * DAY_MS);
    const rows = await this.#deps.earn.rewards(ctx, from, scope);
    const [latest, chainNames] = await Promise.all([
      this.#deps.latestPrices(powerPriceIds(rows.map((r) => r.assetId))),
      this.#deps.chainNames(),
    ]);
    return { range, from: from.toISOString(), ...summarizeRewards(rows, latest, chainNames) };
  }
}
