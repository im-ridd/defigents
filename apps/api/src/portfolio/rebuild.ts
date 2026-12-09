import type { ChainState } from './valuation.ts';

/**
 * Past value of a portfolio (Fase 4, block 4d): the balances of a (wallet, chain) are rebuilt
 * backwards from a snapshot (the anchor: the latest one its complete history explains), taking
 * away what moved after each moment. Before the first transaction they must be zero: what is left
 * is the part the history does not explain (the reconciliation, ADR 0017). The past is never
 * invented: before the bucket of the first transaction the states are empty.
 */
export interface RebuildInput {
  readonly walletId: string;
  readonly chainId: string;
  /** Bucket of the anchor; buckets before it are rebuilt, -1 is the state carried into the range. */
  readonly anchorBucket: number;
  readonly anchor: ChainState['balances'];
  /** Net flows up to the anchor (movements, fees as negative), per asset and bucket (-1 = before the range). */
  readonly flows: readonly { assetId: string; bucket: number; delta: bigint }[];
  readonly decimals: ReadonlyMap<string, number>;
}

export interface RebuildResult {
  /** States for buckets -1 .. anchorBucket - 1 (balances never negative; empty before the first transaction). */
  readonly states: ChainState[];
  /** Balance left before the first transaction, per asset: non-zero only where the history misses something. */
  readonly opening: Map<string, bigint>;
}

export function rebuildStates(input: RebuildInput): RebuildResult {
  const balance = new Map<string, bigint>(input.anchor.map((b) => [b.assetId, b.raw]));
  const decimals = new Map(input.decimals);
  for (const b of input.anchor) decimals.set(b.assetId, b.decimals);
  const byBucket = Map.groupBy(input.flows, (f) => f.bucket);
  const states: ChainState[] = [];
  // Walking back: the state at the end of bucket i is the next one minus what bucket i + 1 moved.
  for (let bucket = input.anchorBucket; bucket >= 0; bucket--) {
    for (const flow of byBucket.get(bucket) ?? []) {
      balance.set(flow.assetId, (balance.get(flow.assetId) ?? 0n) - flow.delta);
    }
    states.push({
      walletId: input.walletId,
      chainId: input.chainId,
      bucket: bucket - 1,
      balances: [...balance].flatMap(([assetId, raw]) => {
        const d = decimals.get(assetId);
        return raw > 0n && d !== undefined ? [{ assetId, raw, decimals: d }] : [];
      }),
    });
  }
  for (const flow of byBucket.get(-1) ?? []) {
    balance.set(flow.assetId, (balance.get(flow.assetId) ?? 0n) - flow.delta);
  }
  const opening = new Map([...balance].filter(([, raw]) => raw !== 0n));
  // Before the first transaction the wallet held nothing as far as anyone can tell.
  const first = Math.min(...input.flows.map((f) => f.bucket));
  const known = states.map((s) => (s.bucket < first ? { ...s, balances: [] } : s));
  return { states: known.toReversed(), opening };
}
