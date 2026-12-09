import type { HistoryResponse } from '@defigents/api-contract';
import {
  addDecimals,
  amount,
  compareDecimals,
  decimal,
  formatUnits,
  roundDecimal,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import type { PastData } from './portfolio-repository.ts';
import { rebuildStates } from './rebuild.ts';
import type { ChainState } from './valuation.ts';

/** Snapshots of the anchored (wallet, chain) pairs from their anchor's bucket on; earlier ones give way. */
export function afterAnchors<T extends { walletId: string; chainId: string; bucket: number }>(
  states: readonly T[],
  anchors: ReadonlyMap<string, number>,
): T[] {
  return states.filter((s) => s.bucket >= (anchors.get(`${s.walletId}|${s.chainId}`) ?? -1));
}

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
  /** Per `walletId|chainId` rebuilt, the anchor's bucket: snapshots before it give way to the rebuilt states. */
  readonly anchors: Map<string, number>;
  /** Start of the latest bucket whose earlier values include rebuilt balances; null when none are. */
  readonly rebuiltBefore: number | null;
  /** Chains whose earlier values miss something the history does not explain, or have no history at all. */
  readonly approximate: Set<string>;
  /** Chains whose history is still being read: their value starts at their first snapshot. */
  readonly loading: Set<string>;
  /** Why each approximate chain is approximate (several wallets on a chain add up). */
  readonly reasons: Map<string, ApproximateReason>;
}

export interface ApproximateReason {
  reason: 'unexplained' | 'incomplete' | 'no-history';
  /** Per asset: balance left before the first transaction (positive = more than the history explains). */
  gaps: Map<string, { raw: bigint; decimals: number; usd: DecimalString }>;
}

/** Assets left unexplained by the history for at least DRIFT_USD (spam and unpriced ones never count). */
function unexplained(opening: ReadonlyMap<string, bigint>, input: PastInput): ApproximateReason['gaps'] {
  const gaps: ApproximateReason['gaps'] = new Map();
  for (const [assetId, raw] of opening) {
    const price = input.latestPrices.get(assetId);
    const decimals = input.decimals.get(assetId);
    if (input.spam.has(assetId) || price === undefined || decimals === undefined) continue;
    const usd = valueOf(amount(raw < 0n ? -raw : raw, decimals), price);
    if (compareDecimals(usd, DRIFT_USD) >= 0) gaps.set(assetId, { raw, decimals, usd });
  }
  return gaps;
}

/** When wallets of a chain disagree, the reason that says most wins. */
const RANK: Readonly<Record<ApproximateReason['reason'], number>> = { 'no-history': 0, unexplained: 1, incomplete: 2 };

/** Records why a chain is approximate; the gaps of several wallets add up. */
function note(
  out: PastValue,
  chainId: string,
  reason: ApproximateReason['reason'],
  gaps: ApproximateReason['gaps'],
): void {
  out.approximate.add(chainId);
  const current: ApproximateReason = out.reasons.get(chainId) ?? { reason, gaps: new Map() };
  if (RANK[reason] > RANK[current.reason]) current.reason = reason;
  for (const [assetId, gap] of gaps) {
    const seen = current.gaps.get(assetId);
    current.gaps.set(assetId, seen ? { ...gap, raw: seen.raw + gap.raw, usd: addDecimals(seen.usd, gap.usd) } : gap);
  }
  out.reasons.set(chainId, current);
}

/** The reasons as shown: network names, asset symbols, amounts and values (largest first). */
export function reasonsView(
  reasons: PastValue['reasons'],
  chainNames: ReadonlyMap<string, string>,
  symbols: ReadonlyMap<string, string | null>,
): HistoryResponse['rebuilt']['reasons'] {
  return [...reasons]
    .map(([chainId, r]) => ({
      chainName: chainNames.get(chainId) ?? chainId,
      reason: r.reason,
      assets: [...r.gaps]
        .toSorted(([, a], [, b]) => compareDecimals(b.usd, a.usd))
        .map(([assetId, g]) => ({
          symbol: symbols.get(assetId) ?? null,
          amount: decimal(formatUnits(amount(g.raw, g.decimals))),
          valueUsd: roundDecimal(g.usd, 2),
        })),
    }))
    .toSorted((a, b) => a.chainName.localeCompare(b.chainName));
}

type Anchor = PastInput['past']['anchors'][number];
type Flow = PastInput['past']['flows'][number];

/**
 * One (wallet, chain) with a complete history: rebuilt back to its first transaction, then
 * reconciled. Never moved: nothing to rebuild, its snapshots stay.
 */
function rebuildChain(out: PastValue, input: PastInput, anchor: Anchor, anchorBucket: number, own: Flow[]): void {
  const result = rebuildStates({
    walletId: anchor.walletId,
    chainId: anchor.chainId,
    anchorBucket,
    anchor: anchor.balances,
    flows: own.map((f) => ({ assetId: f.assetId, bucket: input.index(f.bucketStart), delta: f.delta })),
    decimals: input.decimals,
  });
  if (own.length > 0) {
    out.states.push(...result.states);
    out.anchors.set(`${anchor.walletId}|${anchor.chainId}`, anchorBucket);
  }
  const gaps = unexplained(result.opening, input);
  // Transactions read only in part (old Solana ones) explain a gap better than "unexplained".
  const incomplete = own.some((f) => !f.complete);
  if (gaps.size > 0 || incomplete) note(out, anchor.chainId, incomplete ? 'incomplete' : 'unexplained', gaps);
}

/**
 * Balances of each (wallet, chain) before its anchor, rebuilt from its history when the history is
 * complete (block 4d), back to its first transaction, with the reconciliation of each network.
 * Until then, and without any transaction, the snapshots alone: the value starts on the first day
 * the wallet was seen holding something, never before.
 */
export function pastValue(input: PastInput): PastValue {
  const out: PastValue = {
    states: [],
    anchors: new Map(),
    rebuiltBefore: null,
    approximate: new Set(),
    loading: new Set(),
    reasons: new Map(),
  };
  const flows = Map.groupBy(input.past.flows, (f) => `${f.walletId}|${f.chainId}`);
  for (const anchor of input.past.anchors) {
    const anchorBucket = input.index(anchor.bucketStart);
    // Anchored before the range: the snapshots cover all of it.
    if (anchorBucket < 0) continue;
    const key = `${anchor.walletId}|${anchor.chainId}`;
    if (input.past.complete.has(key)) {
      rebuildChain(out, input, anchor, anchorBucket, flows.get(key) ?? []);
    } else if (input.past.started.has(key)) {
      // History still being read: the snapshots alone until it is done.
      out.loading.add(anchor.chainId);
    } else {
      // Networks without a history provider never start one: they stay approximate.
      note(out, anchor.chainId, 'no-history', new Map());
    }
  }
  const rebuilt = [...out.anchors.values()];
  return { ...out, rebuiltBefore: rebuilt.length > 0 ? Math.max(...rebuilt) : null };
}
