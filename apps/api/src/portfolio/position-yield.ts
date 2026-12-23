import type { PositionView } from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  ExactSum,
  multiplyDecimals,
  negateDecimal,
  parseDecimal,
  roundDecimal,
  type DecimalString,
} from '@defigents/core';

/**
 * Yearly return of positions (Fase 3, block 3d), from the yields of DeFi pools (DefiLlama): a
 * line earns the APY of the pool of the same protocol, on the same chain, holding the same
 * token; a liquidity position the pool holding all its tokens. A loan costs what that pool charges
 * for its token (DefiLlama), and the position's return is what is left after paying it. Pure: no I/O.
 */
export interface PoolYield {
  readonly chainId: string;
  readonly project: string;
  readonly underlying: readonly string[];
  readonly tvlUsd: DecimalString;
  readonly apy: DecimalString | null;
  /** Yearly cost of borrowing the pool's token, net of rewards to borrowers. */
  readonly apyBorrow: DecimalString | null;
}

/** Roles that earn the pool's yield. */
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

/**
 * The rate of the biggest pool of the protocol on the chain that holds every asset asked and has
 * that rate; null when none does.
 */
function rateFor(
  rate: 'apy' | 'apyBorrow',
  pools: readonly PoolYield[],
  position: Pick<PositionView, 'chainId' | 'protocol'>,
  assets: readonly string[],
): DecimalString | null {
  const protocol = normalized(position.protocol);
  const biggest = pools
    .filter(
      (p) =>
        p[rate] !== null &&
        p.chainId === position.chainId &&
        normalized(p.project) === protocol &&
        assets.every((a) => p.underlying.includes(a)),
    )
    .toSorted((a, b) => compareDecimals(b.tvlUsd, a.tvlUsd))[0];
  return biggest?.[rate] ?? null;
}

/**
 * Yearly rate of each line, null when unknown: what an earning line pays (liquidity: one pool for
 * all its tokens), what a loan costs.
 */
export function lineYields(position: PositionView, pools: readonly PoolYield[]): (DecimalString | null)[] {
  const earning = position.lines.filter((l) => EARNING.has(l.role));
  const pair = position.kind === 'liquidity' && earning.length > 1 ? earning.map((l) => l.assetId) : undefined;
  return position.lines.map((line) => {
    if (line.role === 'borrowed') return rateFor('apyBorrow', pools, position, [line.assetId]);
    return EARNING.has(line.role) ? rateFor('apy', pools, position, pair ?? [line.assetId]) : null;
  });
}

/** Value-weighted average of percentages, two decimals; null with nothing to weigh. */
export function weightedApy(parts: readonly { valueUsd: DecimalString; apy: DecimalString }[]): DecimalString | null {
  const weight = new ExactSum();
  const total = new ExactSum();
  for (const part of parts) {
    if (compareDecimals(part.valueUsd, decimal('0')) <= 0) continue;
    weight.add(parseDecimal(part.valueUsd));
    total.add(parseDecimal(multiplyDecimals(part.valueUsd, part.apy)));
  }
  const ratio = divideDecimals(total.total(), weight.total(), 6);
  return ratio === undefined ? null : roundDecimal(ratio, 2);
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

/**
 * Yearly return of a position with a loan on what it is really worth: what the deposits earn minus
 * what the loans cost, over deposits minus loans. Null when a line's value or rate is unknown (a
 * return without a cost would look better than it is) or when the loans are not covered.
 */
function netApy(lines: readonly Line[], yields: readonly (DecimalString | null)[]): DecimalString | null {
  const income = new ExactSum();
  const worth = new ExactSum();
  for (const [i, line] of lines.entries()) {
    const loan = line.role === 'borrowed';
    if (!loan && !EARNING.has(line.role)) continue;
    const rate = yields[i] ?? null;
    if (rate === null || line.valueUsd === null) return null;
    const value = loan ? negateDecimal(decimal(line.valueUsd)) : decimal(line.valueUsd);
    income.add(parseDecimal(multiplyDecimals(value, rate)));
    worth.add(parseDecimal(value));
  }
  if (compareDecimals(worth.total(), decimal('0')) <= 0) return null;
  const ratio = divideDecimals(income.total(), worth.total(), 6);
  return ratio === undefined ? null : roundDecimal(ratio, 2);
}

/**
 * Yearly return of a whole position: its earning lines (Power: the chain's base yield) weighted by
 * value; with a loan, what is left after its cost.
 */
export function positionApy(position: PositionView, yields: readonly (DecimalString | null)[]): DecimalString | null {
  if (position.lines.some((l) => l.role === 'borrowed')) return netApy(position.lines, yields);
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
  return earned === null || share === undefined ? null : roundDecimal(multiplyDecimals(earned, share), 2);
}

/** Base yield plus what delegations pay: the whole yearly return of a position, for the Earn total. */
export function totalYield(position: PositionView): DecimalString | null {
  const base = position.apy === null ? null : decimal(position.apy);
  const extra = delegationYield(position);
  if (extra === null) return base;
  return base === null ? extra : addDecimals(base, extra);
}
