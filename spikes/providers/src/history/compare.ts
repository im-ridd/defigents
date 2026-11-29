import { z } from 'zod';
import { chainById } from '../chains.ts';
import { errorText, jsonRpc } from '../http.ts';
import { endpoints } from '../truth/evm.ts';
import type { TokenKey } from '../types.ts';
import type { HistoryItem, HistoryRun } from './types.ts';

const VERIFY_SAMPLE = 12;
const DISAGREEMENT_SAMPLE = 6;

export interface ProviderCoverage {
  provider: string;
  available: boolean;
  found: number;
}

export interface ChainHistory {
  chain: string;
  union: number;
  coverage: ProviderCoverage[];
}

export interface Verification {
  chain: string;
  hash: string;
  foundBy: string;
  /** true = the tx exists on chain, false = it does not, undefined = could not check. */
  exists: boolean | undefined;
  error: string | undefined;
}

export interface TransferAgreement {
  compared: number;
  agree: number;
  disagreements: string[];
}

export interface HistoryComparison {
  windowStart: number | undefined;
  /** Transactions left out of the comparison because no provider gave them a date, per chain. */
  undated: Record<string, number>;
  chains: ChainHistory[];
  verifications: Verification[];
  agreement: TransferAgreement;
}

/** Undated items cannot be placed in the window, so they are left out (and counted) when a window applies. */
function inWindow(item: HistoryItem, windowStart: number | undefined): boolean {
  if (windowStart === undefined) return true;
  return item.timestamp !== undefined && item.timestamp >= windowStart;
}

/** Some providers omit the timestamp on some chains: borrow it from another provider that saw the same tx. */
function fillTimestamps(runs: readonly HistoryRun[]): void {
  const known = new Map<string, number>();
  for (const run of runs) {
    for (const [key, item] of run.items) if (item.timestamp !== undefined && !known.has(key)) known.set(key, item.timestamp);
  }
  for (const run of runs) {
    for (const [key, item] of run.items) item.timestamp ??= known.get(key);
  }
}

function countUndated(runs: readonly HistoryRun[]): Record<string, number> {
  const undated = new Set<string>();
  for (const run of runs) for (const [key, item] of run.items) if (item.timestamp === undefined) undated.add(key);
  const byChain: Record<string, number> = {};
  for (const key of undated) byChain[chainOf(key)] = (byChain[chainOf(key)] ?? 0) + 1;
  return byChain;
}

function windowedKeys(run: HistoryRun, windowStart: number | undefined): Set<string> {
  const keys = new Set<string>();
  for (const [key, item] of run.items) if (inWindow(item, windowStart)) keys.add(key);
  return keys;
}

function chainOf(key: string): string {
  return key.slice(0, key.lastIndexOf(':'));
}

/** Only the period every provider fully covered is compared: older items depend on page limits. */
export function compareHistory(runs: readonly HistoryRun[]): Omit<HistoryComparison, 'verifications'> & { onlyOne: Verification[] } {
  fillTimestamps(runs);
  const cutoffs = runs.flatMap((r) => (r.cutoff === undefined ? [] : [r.cutoff]));
  const windowStart = cutoffs.length > 0 ? Math.max(...cutoffs) : undefined;
  const undated = windowStart === undefined ? {} : countUndated(runs);
  const keysByRun = new Map(runs.map((r) => [r.provider, windowedKeys(r, windowStart)]));
  const union = new Set([...keysByRun.values()].flatMap((s) => [...s]));
  const chains = [...new Set([...union].map(chainOf))].sort();
  return {
    windowStart,
    undated,
    chains: chains.map((chain) => chainHistory(chain, union, runs, keysByRun)),
    onlyOne: onlyOneProvider(union, runs, keysByRun),
    agreement: compareTransfers(runs, windowStart),
  };
}

function chainHistory(
  chain: string,
  union: ReadonlySet<string>,
  runs: readonly HistoryRun[],
  keysByRun: ReadonlyMap<string, Set<string>>,
): ChainHistory {
  const chainKeys = [...union].filter((k) => chainOf(k) === chain);
  return {
    chain,
    union: chainKeys.length,
    coverage: runs.map((run) => ({
      provider: run.provider,
      available: run.chainsOk.has(chain),
      found: chainKeys.filter((k) => keysByRun.get(run.provider)?.has(k)).length,
    })),
  };
}

/** Transactions only one provider reports, on chains where at least one other provider answered. */
function onlyOneProvider(
  union: ReadonlySet<string>,
  runs: readonly HistoryRun[],
  keysByRun: ReadonlyMap<string, Set<string>>,
): Verification[] {
  const out: Verification[] = [];
  for (const key of union) {
    const chain = chainOf(key);
    const finders = runs.filter((r) => keysByRun.get(r.provider)?.has(key));
    const othersAvailable = runs.some((r) => r.chainsOk.has(chain) && !finders.includes(r));
    const only = finders.length === 1 ? finders[0] : undefined;
    if (only && othersAvailable) {
      out.push({ chain, hash: key.slice(chain.length + 1), foundBy: only.provider, exists: undefined, error: undefined });
    }
  }
  return out;
}

/** Checks a sample of "only one provider" transactions directly on chain. */
export async function verifySample(candidates: readonly Verification[]): Promise<Verification[]> {
  const sample = candidates.slice(0, VERIFY_SAMPLE);
  for (const v of sample) await verifyOne(v);
  return sample;
}

async function verifyOne(v: Verification): Promise<void> {
  const chain = chainById(v.chain);
  const endpoint = chain ? endpoints(chain)[0] : undefined;
  if (!endpoint) {
    v.error = 'chain non in registro o RPC mancante';
    return;
  }
  try {
    const tx = z.unknown().parse(await jsonRpc(endpoint.provider, endpoint.url, 'eth_getTransactionByHash', [v.hash]));
    v.exists = tx !== null;
  } catch (error) {
    v.error = errorText(error);
  }
}

function netByToken(item: HistoryItem): Map<TokenKey, bigint> {
  const net = new Map<TokenKey, bigint>();
  for (const t of item.transfers) net.set(t.token, (net.get(t.token) ?? 0n) + (t.direction === 'in' ? t.raw : -t.raw));
  for (const [token, value] of net) if (value === 0n) net.delete(token);
  return net;
}

function sameNet(a: ReadonlyMap<TokenKey, bigint>, b: ReadonlyMap<TokenKey, bigint>): boolean {
  if (a.size !== b.size) return false;
  for (const [token, value] of a) if (b.get(token) !== value) return false;
  return true;
}

function describeNet(net: ReadonlyMap<TokenKey, bigint>, symbols: ReadonlyMap<TokenKey, string>): string {
  if (net.size === 0) return 'nessun movimento';
  return [...net].map(([token, value]) => `${value > 0n ? '+' : ''}${value} ${symbols.get(token) ?? token.slice(0, 8)}`).join(', ');
}

/** For transactions seen by both Zerion and Alchemy: do they agree on what moved in and out? */
function compareTransfers(runs: readonly HistoryRun[], windowStart: number | undefined): TransferAgreement {
  const zerion = runs.find((r) => r.provider === 'zerion-transactions');
  const alchemy = runs.find((r) => r.provider === 'alchemy-transfers');
  const result: TransferAgreement = { compared: 0, agree: 0, disagreements: [] };
  if (!zerion || !alchemy) return result;
  for (const [key, z] of zerion.items) {
    const a = alchemy.items.get(key);
    if (!a || !inWindow(z, windowStart)) continue;
    result.compared += 1;
    const zNet = netByToken(z);
    const aNet = netByToken(a);
    if (sameNet(zNet, aNet)) {
      result.agree += 1;
      continue;
    }
    if (result.disagreements.length < DISAGREEMENT_SAMPLE) {
      const symbols = new Map([...z.transfers, ...a.transfers].flatMap((t) => (t.symbol ? [[t.token, t.symbol] as const] : [])));
      result.disagreements.push(
        `${key.slice(0, 22)}… [${z.kinds.join(',')}] Zerion: ${describeNet(zNet, symbols)} | Alchemy: ${describeNet(aNet, symbols)}`,
      );
    }
  }
  return result;
}
