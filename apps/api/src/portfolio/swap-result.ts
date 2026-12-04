import type { ActivityItem, ActivityMovement } from '@defigents/api-contract';
import { addDecimals, decimal, multiplyDecimals, roundDecimal, sumDecimals, type DecimalString } from '@defigents/core';

/** Kinds whose coins went out for others: a swap, or a trade on a chain's internal market. */
const TRADES = new Set<ActivityItem['kind']>(['swap', 'trade']);
/** Steem/Hive Power is not traded. */
const isPower = (m: ActivityMovement): boolean => m.assetId.endsWith('/nai:000000037');

const unsigned = (amount: string): DecimalString => decimal(amount.replace(/^-/, ''));

/** The value of the movements at the prices given; undefined when one has no amount or no price. */
function worth(
  movements: readonly ActivityMovement[],
  price: (m: ActivityMovement) => DecimalString | undefined,
): DecimalString | undefined {
  const values: DecimalString[] = [];
  for (const m of movements) {
    const usd = price(m);
    if (m.amount === null || usd === undefined) return undefined;
    values.push(multiplyDecimals(unsigned(m.amount), usd));
  }
  return roundDecimal(sumDecimals(values), 2);
}

/**
 * A swap measured today (the user's request of 2026-12-04): what was received is worth now,
 * against what was given had it been kept, and what that was worth at the time. Spam movements are
 * left out. Pure: prices are given, `then` keyed by asset. Null when a coin has no price.
 */
export function swapResult(
  item: Pick<ActivityItem, 'kind' | 'movements'>,
  now: ReadonlyMap<string, DecimalString>,
  then: ReadonlyMap<string, DecimalString>,
): ActivityItem['swap'] {
  if (!TRADES.has(item.kind)) return null;
  const moved = item.movements.filter((m) => !m.spam);
  if (moved.some(isPower)) return null;
  const given = moved.filter((m) => m.raw.startsWith('-'));
  const received = moved.filter((m) => !m.raw.startsWith('-'));
  if (given.length === 0 || received.length === 0) return null;
  const kept = worth(given, (m) => now.get(m.assetId));
  const got = worth(received, (m) => now.get(m.assetId));
  if (kept === undefined || got === undefined) return null;
  return {
    thenUsd: worth(given, (m) => then.get(m.assetId)) ?? null,
    keptUsd: kept,
    receivedUsd: got,
    resultUsd: addDecimals(got, multiplyDecimals(kept, decimal('-1'))),
  };
}
