import { valueOf, amount, compareDecimals, decimal, type DecimalString } from '@defigents/core';
import type { PastData } from './portfolio-repository.ts';
import { rebuildStates } from './rebuild.ts';
import type { ChainState } from './valuation.ts';

/**
 * A rebuilt network is "approximate" when the history leaves at least this much value unexplained
 * (at today's prices): smaller gaps are dust (fractions of a cent of gas, rounding of rewards).
 */
const DRIFT_USD = decimal('1');

export interface PastInput {
  readonly past: PastData;
  /** Bucket index of a bucket start (-1 = before the range). */
  readonly index: (start: Date | null) => number;
  readonly decimals: ReadonlyMap<string, number>;
  readonly spam: ReadonlySet<string>;
  readonly latestPrices: ReadonlyMap<string, DecimalString>;
}

export interface PastValue {
  /** Rebuilt states, to be valued with the snapshots. */
  readonly states: ChainState[];
  /** Start of the latest bucket whose earlier values include rebuilt balances; null when none are. */
  readonly rebuiltBefore: number | null;
  /** Chains whose rebuilt values miss something the history does not explain. */
  readonly approximate: Set<string>;
  /** Chains whose history is still being read: their value starts at their first snapshot. */
  readonly loading: Set<string>;
}

function unexplainedUsd(opening: ReadonlyMap<string, bigint>, input: PastInput): DecimalString[] {
  return [...opening].flatMap(([assetId, raw]) => {
    const price = input.latestPrices.get(assetId);
    const decimals = input.decimals.get(assetId);
    if (input.spam.has(assetId) || price === undefined || decimals === undefined) return [];
    return [valueOf(amount(raw < 0n ? -raw : raw, decimals), price)];
  });
}

/**
 * Balances of each (wallet, chain) before its first snapshot, rebuilt from its history when the
 * history is complete (block 4d), with the reconciliation of each network.
 */
export function pastValue(input: PastInput): PastValue {
  const out: PastValue = { states: [], rebuiltBefore: null, approximate: new Set(), loading: new Set() };
  const flows = Map.groupBy(input.past.flows, (f) => `${f.walletId}|${f.chainId}`);
  let latest = -1;
  for (const anchor of input.past.anchors) {
    const anchorBucket = input.index(anchor.bucketStart);
    // Anchored before the range: the snapshots cover all of it.
    if (anchorBucket < 0) continue;
    const key = `${anchor.walletId}|${anchor.chainId}`;
    if (!input.past.complete.has(key)) {
      // Networks without a history provider never start one: nothing to wait for.
      if (input.past.started.has(key)) out.loading.add(anchor.chainId);
      continue;
    }
    const own = flows.get(key) ?? [];
    const result = rebuildStates({
      walletId: anchor.walletId,
      chainId: anchor.chainId,
      anchorBucket,
      anchor: anchor.balances,
      flows: own.map((f) => ({ assetId: f.assetId, bucket: input.index(f.bucketStart), delta: f.delta })),
      decimals: input.decimals,
    });
    out.states.push(...result.states);
    latest = Math.max(latest, anchorBucket);
    const drift = unexplainedUsd(result.opening, input).some((usd) => compareDecimals(usd, DRIFT_USD) >= 0);
    if (drift || own.some((f) => !f.complete)) out.approximate.add(anchor.chainId);
  }
  return { ...out, rebuiltBefore: latest >= 0 ? latest : null };
}
