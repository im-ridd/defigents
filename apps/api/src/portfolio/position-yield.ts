import type { PositionView } from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  ExactSum,
  parseDecimal,
  roundDecimal,
  type DecimalString,
} from '@defigents/core';

/**
 * Yearly return of positions (Fase 3, block 3d), from the yields of DeFi pools (DefiLlama): a
 * line earns the APY of the pool of the same protocol, on the same chain, holding the same
 * token; a liquidity position the pool holding all its tokens. Pure: no I/O.
 */
export interface PoolYield {
  readonly chainId: string;
  readonly project: string;
  readonly underlying: readonly string[];
  readonly tvlUsd: DecimalString;
  readonly apy: DecimalString;
}

/** Roles that earn the pool's yield; borrowing costs are not known here, so loans show supply APY only. */
const EARNING = new Set(['supplied', 'staked']);
/** Roles that add to (or take from) what a position is worth; delegations are part of `staked`. */
const SIGN: Readonly<Partial<Record<string, 1n | -1n>>> = {
  staked: 1n,
  supplied: 1n,
  unclaimed: 1n,
  unstaking: 1n,
  borrowed: -1n,
};

type Line = PositionView['lines'][number];

/** Protocol names differ a little between sources: compared without version separators or case. */
const normalized = (name: string): string => name.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

/** The biggest pool of the protocol on the chain holding every asset asked; undefined when none does. */
function poolFor(
  pools: readonly PoolYield[],
  position: Pick<PositionView, 'chainId' | 'protocol'>,
  assets: readonly string[],
): PoolYield | undefined {
  const protocol = normalized(position.protocol);
  return pools
    .filter(
      (p) =>
        p.chainId === position.chainId &&
        normalized(p.project) === protocol &&
        assets.every((a) => p.underlying.includes(a)),
    )
    .toSorted((a, b) => compareDecimals(b.tvlUsd, a.tvlUsd))[0];
}

/** APY of each earning line (null when no pool matches). Liquidity: one pool for all its tokens. */
export function lineYields(position: PositionView, pools: readonly PoolYield[]): (DecimalString | null)[] {
  const earning = position.lines.filter((l) => EARNING.has(l.role));
  const pair = position.kind === 'liquidity' && earning.length > 1;
  const shared = pair
    ? poolFor(
        pools,
        position,
        earning.map((l) => l.assetId),
      )
    : undefined;
  return position.lines.map((line) => {
    if (!EARNING.has(line.role)) return null;
    const pool = pair ? shared : poolFor(pools, position, [line.assetId]);
    return pool?.apy ?? null;
  });
}

/** Value-weighted average of percentages, two decimals; null with nothing to weigh. */
export function weightedApy(parts: readonly { valueUsd: DecimalString; apy: DecimalString }[]): DecimalString | null {
  const weight = new ExactSum();
  const total = new ExactSum();
  for (const part of parts) {
    if (compareDecimals(part.valueUsd, decimal('0')) <= 0) continue;
    weight.add(parseDecimal(part.valueUsd));
    total.add(parseDecimal(decimal(multiply(part.valueUsd, part.apy))));
  }
  const ratio = divideDecimals(total.total(), weight.total(), 6);
  return ratio === undefined ? null : roundDecimal(ratio, 2);
}

function multiply(a: DecimalString, b: DecimalString): string {
  const sum = new ExactSum();
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  sum.add({ units: x.units * y.units, scale: x.scale + y.scale });
  return sum.total();
}

/** What a position is worth: what it holds or earns, minus what it owes. */
export function positionValue(lines: readonly Pick<Line, 'role' | 'valueUsd'>[]): DecimalString {
  const sum = new ExactSum();
  for (const line of lines) {
    const sign = SIGN[line.role];
    if (sign === undefined || line.valueUsd === null) continue;
    const value = parseDecimal(decimal(line.valueUsd));
    sum.add({ units: value.units * sign, scale: value.scale });
  }
  return roundDecimal(sum.total(), 2);
}

/** Yearly return of a whole position: its earning lines (Power: the chain's base yield) weighted by value. */
export function positionApy(position: PositionView, yields: readonly (DecimalString | null)[]): DecimalString | null {
  const parts = position.lines.flatMap((line, i) => {
    const apy = yields[i];
    return apy === null || apy === undefined || line.valueUsd === null
      ? []
      : [{ valueUsd: decimal(line.valueUsd), apy }];
  });
  return weightedApy(parts);
}

/**
 * What paid delegations add to a Steem/Hive Power position, as a yearly rate on the whole power
 * owned (delegated or not): shown with the delegations, counted in the Earn total.
 */
export function delegationYield(position: PositionView): DecimalString | null {
  const delegated = position.entries.flatMap((e) =>
    e.apr === null || e.valueUsd === null ? [] : [{ valueUsd: decimal(e.valueUsd), apy: decimal(e.apr) }],
  );
  const own = position.lines.find((l) => l.role === 'staked')?.valueUsd;
  if (delegated.length === 0 || own === null || own === undefined) return null;
  const earned = weightedApy(delegated);
  const delegatedUsd = new ExactSum();
  for (const d of delegated) delegatedUsd.add(parseDecimal(d.valueUsd));
  const share = divideDecimals(delegatedUsd.total(), decimal(own), 6);
  return earned === null || share === undefined ? null : roundDecimal(decimal(multiply(earned, share)), 2);
}

/** Base yield plus what delegations pay: the whole yearly return of a position, for the Earn total. */
export function totalYield(position: PositionView): DecimalString | null {
  const base = position.apy === null ? null : decimal(position.apy);
  const extra = delegationYield(position);
  if (extra === null) return base;
  return base === null ? extra : addDecimals(base, extra);
}
