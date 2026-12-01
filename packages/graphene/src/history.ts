import {
  classifyTransaction,
  netMovements,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';
import type { GrapheneNode } from './accounts.ts';
import type { GrapheneChain } from './chains.ts';
import { amount, HIVE_OPERATION_IDS, operationEffect, type OpEffect } from './operations.ts';

/** Operations per call at most; the chain's own limit applies when lower (Steem: 100). */
export const GRAPHENE_HISTORY_PAGE = 1000;
/** Older pages read per step while the history is being filled. */
const PAGES_PER_STEP = 20;

/** The node-side filter: two 64-bit masks of operation ids, sent as decimal strings (they exceed 2^53). */
export function operationFilter(ids: readonly number[]): [string, string] {
  let low = 0n;
  let high = 0n;
  for (const id of ids) {
    if (id < 64) low |= 1n << BigInt(id);
    else high |= 1n << BigInt(id - 64);
  }
  return [low.toString(), high.toString()];
}

const HIVE_FILTER = operationFilter(HIVE_OPERATION_IDS);

const HistoryItemSchema = z.tuple([
  z.number().int(),
  z.object({
    trx_id: z.string(),
    block: z.number().int(),
    timestamp: z.string(),
    op: z.tuple([z.string(), z.record(z.string(), z.unknown())]),
  }),
]);
const HistorySchema = z.array(HistoryItemSchema);
export type HistoryItem = z.infer<typeof HistoryItemSchema>;

const VIRTUAL_TRX = /^0+$/;
/** Blocks searched on each side of a Steem power up for a power down that shows the VESTS ratio. */
const VESTS_SEARCH_BLOCKS = 100;
const BlockOpsSchema = z.array(z.object({ op: z.tuple([z.string(), z.record(z.string(), z.unknown())]) }));

interface Group {
  block: number;
  timestamp: string;
  effects: OpEffect[];
  /** A day's total of one reward type: added to what is already stored under the same hash. */
  daily: boolean;
}

/** Where an operation goes: its transaction, its own virtual entry, or the day's total of its reward type. */
function groupKey(effect: OpEffect, index: number, entry: HistoryItem[1]): string {
  if (effect.reward) return `virtual-${effect.reward}-${entry.timestamp.slice(0, 10)}`;
  return VIRTUAL_TRX.test(entry.trx_id) ? `virtual-${String(entry.block)}-${String(index)}` : entry.trx_id;
}

export interface ResolvedOp {
  readonly index: number;
  readonly entry: HistoryItem[1];
  readonly effect: OpEffect;
}

/** Operations of one transaction (virtual ones each on their own, rewards per day) as ledger transactions. */
export function toTransactions(chain: GrapheneChain, ops: readonly ResolvedOp[], source: string): LedgerTransaction[] {
  const groups = new Map<string, Group>();
  for (const { index, entry, effect } of ops) {
    if (effect.movements.length === 0) continue;
    const id = groupKey(effect, index, entry);
    const group = groups.get(id) ?? { block: 0, timestamp: entry.timestamp, effects: [], daily: !!effect.reward };
    group.block = Math.max(group.block, entry.block);
    if (entry.timestamp > group.timestamp) group.timestamp = entry.timestamp;
    group.effects.push(effect);
    groups.set(id, group);
  }
  return [...groups].map(([hash, group]) => {
    const movements = netMovements(group.effects.flatMap((e) => e.movements));
    const byOwner = group.effects.some((e) => e.byOwner);
    return {
      chainId: chain.chainId,
      hash,
      blockNumber: BigInt(group.block),
      timestamp: new Date(`${group.timestamp}Z`),
      status: 'success' as const,
      movements,
      // No fees on these chains: 0 marks an action of the wallet, null one of someone else.
      fee: byOwner ? 0n : null,
      feeAsset: chain.native,
      counterparty: group.effects.find((e) => e.counterparty)?.counterparty ?? null,
      kind: group.effects.find((e) => e.kind)?.kind ?? classifyTransaction('success', movements),
      complete: true,
      source,
      accumulate: group.daily,
    };
  });
}

const StateSchema = z.object({
  v: z.literal(2),
  newest: z.number().int().nullable(),
  oldest: z.number().int().nullable(),
  done: z.boolean(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Operations of one call, oldest first; `last` when nothing older exists. */
interface Page {
  readonly items: readonly HistoryItem[];
  readonly last: boolean;
}

export interface GrapheneHistoryOptions {
  readonly id: string;
  readonly chain: GrapheneChain;
  /** Tried in order: the first node that answers serves the call. */
  readonly nodes: readonly GrapheneNode[];
  /** Operations per call; smaller in fixtures. */
  readonly pageSize?: number | undefined;
  /** Older pages per step; smaller in fixtures. */
  readonly pagesPerStep?: number | undefined;
}

/**
 * Steem/Hive transfers from the account history of the nodes (ADR 0017): exact amounts, no fees.
 * Hive's nodes return only the transfers; on Steem every operation is read and the others skipped.
 * Each step catches up with new operations, then reads older pages.
 */
export class GrapheneHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: GrapheneHistoryOptions;

  constructor(options: GrapheneHistoryOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#options.chain.chainId;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const { chain } = this.#options;
    if (request.chain !== chain.chainId || request.wallet.namespace !== chain.family) {
      throw new ProviderError(this.id, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address;
    const state = parseState(request.state) ?? { v: 2 as const, newest: null, oldest: null, done: false };
    const latest = await this.#page(owner, -1);
    const top = latest.items.at(-1)?.[0] ?? -1;
    const items: HistoryItem[] = [];
    let { newest, oldest, done } = state;
    if (newest === null) {
      items.push(...latest.items);
      oldest = latest.items[0]?.[0] ?? 0;
      done = latest.last;
    } else if (top > newest) {
      items.push(...(await this.#catchUp(owner, newest, latest)));
    }
    newest = Math.max(newest ?? -1, top);
    for (let page = 0; !done && oldest !== null && page < (this.#options.pagesPerStep ?? PAGES_PER_STEP); page++) {
      const older = await this.#page(owner, oldest - 1);
      items.push(...older.items);
      oldest = older.items[0]?.[0] ?? 0;
      done = older.last || oldest === 0;
    }
    const transactions = toTransactions(chain, await this.#resolve(owner, items), this.id);
    // Daily totals add up across steps (each operation is read once); the others are stored once.
    const known = await request.known(transactions.filter((t) => t.accumulate !== true).map((t) => t.hash));
    return {
      transactions: transactions.filter((t) => t.accumulate === true || !known.has(t.hash)),
      assets: [],
      state: JSON.stringify({ v: 2, newest, oldest, done }),
      complete: done,
    };
  }

  /** Operations after `newest`: the latest page, then older pages until `newest` is reached. */
  async #catchUp(owner: string, newest: number, latest: Page): Promise<HistoryItem[]> {
    const out = latest.items.filter(([index]) => index > newest);
    let page = latest;
    let lowest = page.items[0]?.[0];
    while (!page.last && lowest !== undefined && lowest > newest + 1) {
      page = await this.#page(owner, lowest - 1);
      out.unshift(...page.items.filter(([index]) => index > newest));
      lowest = page.items[0]?.[0];
    }
    return out;
  }

  /** The effect of each operation, with the VESTS of Steem power ups worked out at their block. */
  async #resolve(owner: string, items: readonly HistoryItem[]): Promise<ResolvedOp[]> {
    const { chain } = this.#options;
    const out: ResolvedOp[] = [];
    for (const [index, entry] of items) {
      let effect = operationEffect(chain, owner, entry.op[0], entry.op[1]);
      if (effect.vestsFor !== undefined) {
        const vests = await this.#vestsAt(entry.block, effect.vestsFor);
        effect = { ...effect, movements: [...effect.movements, { assetId: chain.power, delta: vests }] };
      }
      out.push({ index, entry, effect });
    }
    return out;
  }

  /**
   * VESTS bought with `native` (raw units) at a block of Steem, whose power up operation does not
   * say it: the ratio of a power down paid in the same block or the nearest ones (any account),
   * which is the chain's ratio at that moment to within a thousandth of a coin.
   */
  async #vestsAt(block: number, native: bigint): Promise<bigint> {
    const { chain } = this.#options;
    for (let distance = 0; distance <= VESTS_SEARCH_BLOCKS; distance++) {
      for (const at of distance === 0 ? [block] : [block - distance, block + distance]) {
        const sample = await this.#powerDownSample(at);
        if (sample) return (native * sample.withdrawn) / sample.deposited;
      }
    }
    throw new ProviderError(this.id, 'transient', `${chain.family}: no VESTS ratio found near block ${String(block)}`);
  }

  /** The largest power down paid in the native coin in a block, if any. */
  async #powerDownSample(block: number): Promise<{ withdrawn: bigint; deposited: bigint } | undefined> {
    const raw = await this.#callAny('condenser_api.get_ops_in_block', [block, true]);
    const parsed = BlockOpsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.id, 'invalid-response', 'block operations');
    let best: { withdrawn: bigint; deposited: bigint } | undefined;
    for (const { op } of parsed.data) {
      if (op[0] !== 'fill_vesting_withdraw') continue;
      const { chain } = this.#options;
      const deposited = amount(chain, op[1].deposited, 1n)[0];
      const withdrawn = amount(chain, op[1].withdrawn, 1n)[0];
      if (deposited?.assetId !== chain.native || withdrawn?.assetId !== chain.power) continue;
      if (!best || deposited.delta > best.deposited) best = { withdrawn: withdrawn.delta, deposited: deposited.delta };
    }
    return best;
  }

  /** Up to a page of operations ending at `start` (-1: the latest). */
  async #page(owner: string, start: number): Promise<Page> {
    const { history } = this.#options.chain;
    const size = this.#options.pageSize ?? Math.min(GRAPHENE_HISTORY_PAGE, history.pageLimit);
    const wanted = start < 0 ? size : Math.min(size, start + 1);
    const limit = history.limitIsSpan ? wanted - 1 : wanted;
    const filter = history.filtersOperations ? HIVE_FILTER : [];
    const items = await this.#call([owner, start, limit, ...filter]);
    // Fewer than asked (with a filter: no older match) or the account's first operation.
    return { items, last: items.length < wanted || items[0]?.[0] === 0 };
  }

  async #call(params: readonly unknown[]): Promise<HistoryItem[]> {
    const raw = await this.#callAny('condenser_api.get_account_history', params);
    const parsed = HistorySchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.id, 'invalid-response', 'account history');
    return parsed.data;
  }

  /** A call on the first node that answers. */
  async #callAny(method: string, params: readonly unknown[]): Promise<unknown> {
    let failure: unknown = new Error(`${this.id}: no node configured`);
    for (const node of this.#options.nodes) {
      try {
        return await node.call(method, params);
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }
}
