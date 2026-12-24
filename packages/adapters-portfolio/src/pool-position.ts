import {
  addAmounts,
  compareDecimals,
  decimal,
  divideDecimals,
  isZero,
  multiplyDecimals,
  roundDecimal,
  sumDecimals,
  type Amount,
  type AssetId,
  type DecimalString,
  type Position,
  type PositionLine,
  type PositionRole,
} from '@defigents/core';
import { SOLANA_MAINNET } from '@defigents/solana';

/** What a wallet has in the pools of a DEX on Solana, the same way for every DEX (ADR 0046). */

export interface PoolAmount {
  readonly assetId: AssetId;
  readonly amount: Amount;
}

/** One position of a wallet in a pool. */
export interface PoolShare {
  /** Out of its price range it earns nothing; a pool without ranges is always in. */
  readonly inRange: boolean;
  readonly holds: readonly PoolAmount[];
  /** Fees and rewards still to collect. */
  readonly unclaimed: readonly PoolAmount[];
}

export interface PoolHolding {
  /** The DEX, as people call it. */
  readonly dex: string;
  /** Its name in DefiLlama. */
  readonly protocol: string;
  readonly pool: string;
  readonly symbols: readonly (string | undefined)[];
  readonly shares: readonly PoolShare[];
  /** What the shares in range earn in a year, in percent. */
  readonly apr: DecimalString | undefined;
}

const NOTHING = decimal('0');
const DAYS = decimal('365');

/** A year at the pace of one day: fees and rewards (USD) over what the pool holds, in percent. */
export function yearOf(dayUsd: DecimalString, tvlUsd: DecimalString): DecimalString | undefined {
  if (compareDecimals(tvlUsd, NOTHING) <= 0) return undefined;
  const share = divideDecimals(multiplyDecimals(dayUsd, decimal('100')), tvlUsd, 12);
  return share === undefined ? undefined : yearOfDailyRate(share);
}

/** A year of a daily rate in percent, without compounding. */
export const yearOfDailyRate = (daily: DecimalString): DecimalString => roundDecimal(multiplyDecimals(daily, DAYS), 2);

/** Average of the rates, each one counting for its value. */
export function averageRate(
  parts: readonly { readonly value: DecimalString; readonly rate: DecimalString }[],
): DecimalString | undefined {
  const total = sumDecimals(parts.map((p) => p.value));
  if (compareDecimals(total, NOTHING) <= 0) return undefined;
  return divideDecimals(sumDecimals(parts.map((p) => multiplyDecimals(p.value, p.rate))), total, 12);
}

function lines(role: PositionRole, amounts: readonly PoolAmount[], apr?: DecimalString): PositionLine[] {
  const byAsset = new Map<AssetId, Amount>();
  for (const { assetId, amount } of amounts) {
    const known = byAsset.get(assetId);
    byAsset.set(assetId, known === undefined ? amount : addAmounts(known, amount));
  }
  return [...byAsset]
    .filter(([, amount]) => !isZero(amount))
    .map(([assetId, amount]) => ({ role, assetId, amount, ...(apr === undefined ? {} : { apr }) }));
}

const some = (amounts: readonly PoolAmount[]): boolean => amounts.some((a) => !isZero(a.amount));

/** How many shares are out of range; one already emptied, with only fees to collect, is not. */
function rangeNote(shares: readonly PoolShare[]): string {
  const holding = shares.filter((s) => some(s.holds));
  const out = holding.filter((s) => !s.inRange).length;
  if (out === 0) return '';
  return out === holding.length ? ' (out of range)' : ` (${String(out)} of ${String(holding.length)} out of range)`;
}

/**
 * Everything a wallet has in one pool, as one position: what is in range with the pool's rate, what
 * is out of range with none. Shares with nothing in them do not count.
 */
export function poolPosition({ dex, protocol, pool, symbols, shares, apr }: PoolHolding): Position[] {
  const full = shares.filter((s) => some([...s.holds, ...s.unclaimed]));
  if (full.length === 0) return [];
  const holds = (inRange: boolean) => full.filter((s) => s.inRange === inRange).flatMap((s) => s.holds);
  const pair = symbols.filter(Boolean).join('-');
  return [
    {
      chainId: SOLANA_MAINNET,
      key: `${protocol}/${pool}`,
      kind: 'liquidity',
      protocol,
      label: `${dex} ${pair || 'pool'}${rangeNote(full)}`,
      lines: [
        ...lines('supplied', holds(true), apr),
        ...lines('supplied', holds(false), NOTHING),
        ...lines(
          'unclaimed',
          full.flatMap((s) => s.unclaimed),
        ),
      ],
      entries: [],
    },
  ];
}
