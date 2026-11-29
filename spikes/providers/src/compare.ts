import { NATIVE, type ChainTruth, type Holding, type ProviderRun, type TokenKey } from './types.ts';
import { absBigInt, shortAddress, toUnits, usd } from './util.ts';

/** A balance is "approximately equal" within 0.1% (rebasing tokens move between two reads). */
const APPROX_DIVISOR = 1000n;
const MISSING_VALUE_THRESHOLD_USD = 1;
const MISSING_TOP = 5;

export interface TruthEntry {
  token: TokenKey;
  raw: bigint;
  decimals: number | undefined;
  symbol: string | undefined;
  usd: number | undefined;
}

export interface Score {
  provider: string;
  /** false when the provider failed or does not support this chain. */
  available: boolean;
  exact: number;
  approx: number;
  mismatch: number;
  missing: number;
  missingPriced: number;
  phantom: number;
  truthUsd: number;
  coveredUsd: number;
  missingTop: string[];
}

export type PriceLookup = (token: TokenKey) => number | undefined;

export function emptyScore(provider: string, available: boolean): Score {
  return {
    provider,
    available,
    exact: 0,
    approx: 0,
    mismatch: 0,
    missing: 0,
    missingPriced: 0,
    phantom: 0,
    truthUsd: 0,
    coveredUsd: 0,
    missingTop: [],
  };
}

/** Non-zero on-chain balances, valued with DefiLlama prices, highest value first. */
export function truthEntries(truth: ChainTruth, priceFor: PriceLookup, symbolHints: ReadonlyMap<TokenKey, string>): TruthEntry[] {
  const out: TruthEntry[] = [];
  if (truth.native !== undefined && truth.native > 0n) {
    out.push(entry(NATIVE, truth.native, truth.nativeDecimals, 'native', priceFor));
  }
  for (const [token, value] of truth.tokens) {
    if (value.raw > 0n) out.push(entry(token, value.raw, value.decimals, value.symbol ?? symbolHints.get(token), priceFor));
  }
  return out.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
}

function entry(
  token: TokenKey,
  raw: bigint,
  decimals: number | undefined,
  symbol: string | undefined,
  priceFor: PriceLookup,
): TruthEntry {
  const price = priceFor(token);
  const value = price !== undefined && decimals !== undefined ? toUnits(raw, decimals) * price : undefined;
  return { token, raw, decimals, symbol, usd: value };
}

export function scoreProvider(run: ProviderRun, chain: string, truth: ChainTruth, entries: readonly TruthEntry[]): Score {
  const score = emptyScore(run.provider, run.chainsOk.has(chain));
  if (!score.available) return score;
  const reported = new Map<TokenKey, Holding>();
  for (const holding of run.holdings) if (holding.chain === chain) reported.set(holding.token, holding);
  for (const truthEntry of entries) classify(score, truthEntry, reported.get(truthEntry.token));
  score.phantom = countPhantoms(reported, truth);
  return score;
}

function classify(score: Score, truthEntry: TruthEntry, holding: Holding | undefined): void {
  const value = truthEntry.usd ?? 0;
  score.truthUsd += value;
  if (!holding) {
    recordMissing(score, truthEntry, value);
    return;
  }
  score.coveredUsd += value;
  if (holding.raw === undefined || holding.raw === truthEntry.raw) {
    score.exact += 1;
  } else if (absBigInt(holding.raw - truthEntry.raw) * APPROX_DIVISOR <= truthEntry.raw) {
    score.approx += 1;
  } else {
    score.mismatch += 1;
  }
}

function recordMissing(score: Score, truthEntry: TruthEntry, value: number): void {
  score.missing += 1;
  if (truthEntry.usd === undefined) return;
  score.missingPriced += 1;
  if (value >= MISSING_VALUE_THRESHOLD_USD && score.missingTop.length < MISSING_TOP) {
    score.missingTop.push(`${truthEntry.symbol ?? shortAddress(truthEntry.token)} (${usd(value)})`);
  }
}

/** Tokens the provider reports with a balance while the chain says zero. */
function countPhantoms(reported: ReadonlyMap<TokenKey, Holding>, truth: ChainTruth): number {
  let count = 0;
  for (const [token, holding] of reported) {
    if (holding.raw === undefined || holding.raw === 0n) continue;
    const onChain = token === NATIVE ? truth.native : truth.tokens.get(token)?.raw;
    if (onChain === 0n) count += 1;
  }
  return count;
}

export function sumScores(provider: string, scores: readonly Score[]): Score {
  const total = emptyScore(provider, scores.some((s) => s.available));
  for (const s of scores) {
    total.exact += s.exact;
    total.approx += s.approx;
    total.mismatch += s.mismatch;
    total.missing += s.missing;
    total.missingPriced += s.missingPriced;
    total.phantom += s.phantom;
    total.coveredUsd += s.coveredUsd;
    total.missingTop.push(...s.missingTop);
  }
  return total;
}
