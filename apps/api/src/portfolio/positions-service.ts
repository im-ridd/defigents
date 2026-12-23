import type { MembershipRole, PositionsResponse, PositionView } from '@defigents/api-contract';
import { amount, decimal, formatUnits, roundDecimal, sumDecimals, valueOf, type DecimalString } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { lineYields, positionApy, positionValue, totalYield, weightedApy, type PoolYield } from './position-yield.ts';
import { APR_WINDOW_DAYS, delegationApr, delegationIncome, incomeKey } from './delegation-apr.ts';
import type { RewardRow } from './earn-repository.ts';
import type { PositionRow, PositionsRepository } from './positions-repository.ts';
import { inPowerUnit, powerPriceIds } from './power-units.ts';
import type { AssetMeta } from './valuation.ts';
import { requireWallet, type WalletScope } from './wallet-scope.ts';

const DAY_MS = 86_400_000;

export interface PositionsServiceDeps {
  positions: PositionsRepository;
  membershipRole: (userId: string, tenantId: string) => Promise<MembershipRole | undefined>;
  walletLabels: (ctx: TenantContext, scope: WalletScope) => Promise<Map<string, string>>;
  latestPrices: (assetIds: readonly string[]) => Promise<Map<string, DecimalString>>;
  assetMeta: (assetIds: readonly string[]) => Promise<Map<string, AssetMeta>>;
  chainNames: () => Promise<Map<string, string>>;
  /** Yields of DeFi pools on these chains (block 3d). */
  pools: (chainIds: readonly string[]) => Promise<PoolYield[]>;
  /** Income since a time (the earn rows): delegation payouts give the yearly rate of delegations. */
  income: (ctx: TenantContext, from: Date, scope: WalletScope) => Promise<RewardRow[]>;
  now?: () => Date;
}

interface Units {
  readonly assetId: string;
  readonly raw: string;
  readonly decimals: number;
}

/** An amount as shown: Steem/Hive Power in SP/HP at today's ratio (display only), valued at today's price. */
export function showAmount(
  units: Units,
  prices: ReadonlyMap<string, DecimalString>,
  meta: ReadonlyMap<string, AssetMeta>,
): { assetId: string; symbol: string | null; amount: DecimalString; valueUsd: DecimalString | null } {
  const raw = amount(BigInt(units.raw), units.decimals);
  const price = prices.get(units.assetId);
  const valueUsd = price === undefined ? null : roundDecimal(valueOf(raw, price), 2);
  const power = inPowerUnit(units.assetId, raw, prices);
  if (power) return { assetId: units.assetId, ...power, valueUsd };
  return {
    assetId: units.assetId,
    symbol: meta.get(units.assetId)?.symbol ?? null,
    amount: decimal(formatUnits(raw)),
    valueUsd,
  };
}

const exact = (r: { raw: string; decimals: number }): DecimalString =>
  decimal(formatUnits(amount(BigInt(r.raw), r.decimals)));

/** Health as shown: factor to two decimals (rounded), USD to cents. */
function healthView(health: NonNullable<PositionRow['data']['health']>): PositionView['health'] {
  return {
    factor: health.factor ? roundDecimal(exact(health.factor), 2) : null,
    collateralUsd: roundDecimal(exact(health.collateralUsd), 2),
    debtUsd: roundDecimal(exact(health.debtUsd), 2),
  };
}

function assetsOf(rows: readonly PositionRow[], payouts: readonly RewardRow[]): string[] {
  const ids = [
    ...payouts.map((p) => p.assetId),
    ...rows.flatMap((r) => [
      ...r.data.lines.map((l) => l.assetId),
      ...r.data.entries.map((e) => e.assetId),
      ...(r.data.next ? [r.data.next.assetId] : []),
    ]),
  ];
  return [...new Set([...ids, ...powerPriceIds(ids)])];
}

/**
 * A position with the APY of each earning line, its own yearly return and its value. A rate given
 * by the source of the position (`given`) comes before the one of the protocol's biggest pool.
 * `own`: the rate its counterparties pay by the source (TON pools), for staked lines no pool has a
 * rate for.
 */
function withYield(
  position: Omit<PositionView, 'valueUsd' | 'apy'>,
  pools: readonly PoolYield[],
  own: DecimalString | null,
  given: Pick<PositionRow['data'], 'lines' | 'apr'>,
): PositionView {
  const base: PositionView = { ...position, valueUsd: positionValue(position.lines), apy: null };
  const yields = lineYields(base, pools).map((y, i) => {
    const source = given.lines[i]?.apr;
    if (source !== undefined) return decimal(source);
    return y ?? (base.lines[i]?.role === 'staked' ? own : null);
  });
  const lines = base.lines.map((l, i) => ({ ...l, apy: yields[i] ?? null }));
  const apy = given.apr === undefined ? positionApy({ ...base, lines }, yields) : decimal(given.apr);
  return { ...base, lines, apy };
}

/** The value-weighted rate the source gave for the position's counterparties (TON pools); null without. */
function sourceRate(
  row: PositionRow,
  entries: readonly { valueUsd: DecimalString | null; apr: DecimalString | null }[],
): DecimalString | null {
  const given = row.data.entries.map((e) => e.apr !== undefined);
  return weightedApy(
    entries.flatMap((e, i) =>
      given[i] === true && e.apr !== null && e.valueUsd !== null ? [{ valueUsd: decimal(e.valueUsd), apy: e.apr }] : [],
    ),
  );
}

/**
 * Totals of the Earn page: value of every position, and the weighted return of those with one
 * (base yield plus what delegations pay).
 */
function summarize(positions: readonly PositionView[]): PositionsResponse['summary'] {
  const rated = positions.flatMap((p) => {
    const apy = totalYield(p);
    return apy === null ? [] : [{ valueUsd: decimal(p.valueUsd), apy }];
  });
  const cents = (values: readonly DecimalString[]): DecimalString => roundDecimal(sumDecimals(values), 2);
  return {
    valueUsd: cents(positions.map((p) => decimal(p.valueUsd))),
    ratedUsd: cents(rated.map((r) => r.valueUsd)),
    apy: weightedApy(rated),
  };
}

/** Positions of a workspace or of one wallet (Fase 3), as shown. Read-only, any member. */
export class PositionsService {
  readonly #deps: PositionsServiceDeps;
  readonly #now: () => Date;

  constructor(deps: PositionsServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  async list(session: SessionContext, tenantId: string, scope: WalletScope): Promise<PositionsResponse> {
    const role = await this.#deps.membershipRole(session.userId, tenantId);
    if (role === undefined) throw new NotFoundError('Workspace not found');
    const ctx: TenantContext = { tenantId, userId: session.userId };
    const labels = await this.#deps.walletLabels(ctx, scope);
    requireWallet(scope, labels);
    const now = this.#now();
    const [rows, income] = await Promise.all([
      this.#deps.positions.list(ctx, scope),
      this.#deps.income(ctx, new Date(now.getTime() - APR_WINDOW_DAYS * DAY_MS), scope),
    ]);
    const payouts = income.filter((r) => r.counterparty !== null);
    const ids = assetsOf(rows, payouts);
    const [prices, meta, chainNames, pools] = await Promise.all([
      this.#deps.latestPrices(ids),
      this.#deps.assetMeta(ids),
      this.#deps.chainNames(),
      this.#deps.pools(rows.map((r) => r.chainId)),
    ]);
    const show = (units: Units) => showAmount(units, prices, meta);
    const earned = delegationIncome(payouts, prices, now);
    const aprOf = (r: PositionRow, name: string, valueUsd: DecimalString | null): DecimalString | null =>
      delegationApr(earned.get(incomeKey(r.walletId, r.chainId, name)), valueUsd);
    const view = (r: PositionRow) => ({
      walletId: r.walletId,
      walletLabel: labels.get(r.walletId) ?? '',
      chainId: r.chainId,
      chainName: chainNames.get(r.chainId) ?? r.chainId,
      key: r.key,
      kind: r.kind,
      protocol: r.protocol,
      label: r.label,
      lines: r.data.lines.map((l) => ({ ...show(l), role: l.role, apy: null })),
      entries: r.data.entries.map((e) => {
        const shown = show(e);
        return { ...shown, name: e.name, apr: e.apr === undefined ? aprOf(r, e.name, shown.valueUsd) : decimal(e.apr) };
      }),
      next: r.data.next ? { ...show(r.data.next), at: new Date(r.data.next.at).toISOString() } : null,
      health: r.data.health ? healthView(r.data.health) : null,
      updatedAt: r.updatedAt.toISOString(),
    });
    const positions: PositionView[] = rows.map((row) => {
      const position = view(row);
      return withYield(position, pools, sourceRate(row, position.entries), row.data);
    });
    return { positions, summary: summarize(positions) };
  }
}
