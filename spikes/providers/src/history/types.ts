import type { TokenKey } from '../types.ts';

export type Direction = 'in' | 'out';

/** One fungible movement inside a transaction, seen from the wallet's point of view. */
export interface HistoryTransfer {
  token: TokenKey;
  symbol: string | undefined;
  direction: Direction;
  raw: bigint;
}

/** One transaction as reported by one provider. */
export interface HistoryItem {
  chain: string;
  hash: string;
  timestamp: number | undefined;
  /** Provider's own label: Zerion operation type, Alchemy categories, Etherscan list names. */
  kinds: string[];
  application: string | undefined;
  spam: boolean | undefined;
  transfers: HistoryTransfer[];
}

export interface HistoryRun {
  provider: string;
  /** Keyed by `chain:hash`. */
  items: Map<string, HistoryItem>;
  chainsOk: Set<string>;
  /**
   * Oldest timestamp reached when the provider stopped before the end of the history (page limit).
   * Comparisons ignore anything older than the newest of these cut-offs.
   */
  cutoff: number | undefined;
  errors: string[];
  notes: string[];
}

export function newHistoryRun(provider: string): HistoryRun {
  return { provider, items: new Map(), chainsOk: new Set(), cutoff: undefined, errors: [], notes: [] };
}

export function itemKey(chain: string, hash: string): string {
  return `${chain}:${hash.toLowerCase()}`;
}

/** Merges an item into the run, combining transfers when the same tx arrives from several queries. */
export function upsertItem(run: HistoryRun, item: HistoryItem): HistoryItem {
  const key = itemKey(item.chain, item.hash);
  const existing = run.items.get(key);
  if (!existing) {
    run.items.set(key, item);
    return item;
  }
  existing.transfers.push(...item.transfers);
  for (const kind of item.kinds) if (!existing.kinds.includes(kind)) existing.kinds.push(kind);
  existing.timestamp ??= item.timestamp;
  return existing;
}

export function applyCutoff(run: HistoryRun, timestamp: number | undefined): void {
  if (timestamp === undefined) return;
  run.cutoff = run.cutoff === undefined ? timestamp : Math.max(run.cutoff, timestamp);
}
