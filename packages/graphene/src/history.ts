import {
  classifyTransaction,
  netMovements,
  parseUnits,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';
import type { GrapheneNode } from './accounts.ts';
import { GRAPHENE_DECIMALS, type GrapheneChain } from './chains.ts';

/** Operations per call at most; the chain's own limit applies when lower (Steem: 100). */
export const GRAPHENE_HISTORY_PAGE = 1000;
/** Older pages read per step while the history is being filled. */
const PAGES_PER_STEP = 20;

/**
 * Hive operation ids (order of `protocol/operations.hpp`, checked on api.hive.blog 2026-12-01) of
 * the transfers between accounts: transfer, transfer_to_savings, fill_transfer_from_savings,
 * fill_recurrent_transfer.
 */
const HIVE_TRANSFER_OPERATIONS = [2, 32, 59, 83];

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

const TRANSFER_FILTER = operationFilter(HIVE_TRANSFER_OPERATIONS);

const ASSET_TEXT = /^(\d+(?:\.\d+)?) ([A-Z]+)$/;

/** "1.000 STEEM" as a signed movement of the right asset; unknown symbols give nothing. */
function amount(chain: GrapheneChain, text: unknown, sign: 1n | -1n): LedgerMovement[] {
  const match = typeof text === 'string' ? ASSET_TEXT.exec(text) : null;
  if (!match) return [];
  const [, value = '0', symbol] = match;
  // Hive keeps the history from before the fork, sometimes printed with the old symbols.
  const native = symbol === chain.nativeSymbol || symbol === 'STEEM';
  const dollar = symbol === chain.dollarSymbol || symbol === 'SBD';
  if (!native && !dollar) return [];
  const asset = native ? chain.native : chain.dollar;
  return [{ assetId: asset, delta: sign * parseUnits(value, GRAPHENE_DECIMALS).raw }];
}

type Data = Record<string, unknown>;

interface OpEffect {
  readonly movements: LedgerMovement[];
  readonly counterparty: string | null;
  /** The wallet signed the operation (it pays no fee on these chains, but it is its action). */
  readonly byOwner: boolean;
}

const NONE: OpEffect = { movements: [], counterparty: null, byOwner: false };
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Value moved between two accounts: out for the sender, in for the receiver, nothing to oneself. */
function between(chain: GrapheneChain, owner: string, from: string, to: string, value: unknown): OpEffect {
  if (from === to) return NONE;
  if (from === owner) return { movements: amount(chain, value, -1n), counterparty: to, byOwner: true };
  if (to === owner) return { movements: amount(chain, value, 1n), counterparty: from, byOwner: false };
  return NONE;
}

type Rule = (chain: GrapheneChain, owner: string, data: Data) => OpEffect;

const transfer: Rule = (c, o, d) => between(c, o, str(d.from), str(d.to), d.amount);

/**
 * Only transfers from one account to another (ADR 0017): rewards, power up/down, conversions and
 * the internal market belong to the earn and staking views, not to the activity.
 */
const RULES: Readonly<Record<string, Rule>> = {
  transfer,
  transfer_to_savings: transfer,
  fill_transfer_from_savings: transfer,
  fill_recurrent_transfer: transfer,
};

export function operationEffect(chain: GrapheneChain, owner: string, type: string, data: Data): OpEffect {
  const rule = RULES[type];
  return rule ? rule(chain, owner, data) : NONE;
}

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
type HistoryItem = z.infer<typeof HistoryItemSchema>;

const VIRTUAL_TRX = /^0+$/;

/** Operations of one transaction (virtual ones each on their own) as one ledger transaction. */
function toTransactions(
  chain: GrapheneChain,
  owner: string,
  items: readonly HistoryItem[],
  source: string,
): LedgerTransaction[] {
  const groups = new Map<string, { block: number; timestamp: string; effects: OpEffect[] }>();
  for (const [index, entry] of items) {
    const effect = operationEffect(chain, owner, entry.op[0], entry.op[1]);
    if (effect.movements.length === 0) continue;
    const id = VIRTUAL_TRX.test(entry.trx_id) ? `virtual-${String(entry.block)}-${String(index)}` : entry.trx_id;
    const group = groups.get(id) ?? { block: entry.block, timestamp: entry.timestamp, effects: [] };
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
      kind: classifyTransaction('success', movements),
      complete: true,
      source,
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
    const transactions = toTransactions(chain, owner, items, this.id);
    const known = await request.known(transactions.map((t) => t.hash));
    return {
      transactions: transactions.filter((t) => !known.has(t.hash)),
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

  /** Up to a page of operations ending at `start` (-1: the latest). */
  async #page(owner: string, start: number): Promise<Page> {
    const { history } = this.#options.chain;
    const size = this.#options.pageSize ?? Math.min(GRAPHENE_HISTORY_PAGE, history.pageLimit);
    const wanted = start < 0 ? size : Math.min(size, start + 1);
    const limit = history.limitIsSpan ? wanted - 1 : wanted;
    const filter = history.filtersOperations ? TRANSFER_FILTER : [];
    const items = await this.#call([owner, start, limit, ...filter]);
    // Fewer than asked (with a filter: no older match) or the account's first operation.
    return { items, last: items.length < wanted || items[0]?.[0] === 0 };
  }

  async #call(params: readonly unknown[]): Promise<HistoryItem[]> {
    let failure: unknown = new Error(`${this.id}: no node configured`);
    for (const node of this.#options.nodes) {
      try {
        const raw = await node.call('condenser_api.get_account_history', params);
        const parsed = HistorySchema.safeParse(raw);
        if (!parsed.success) throw new ProviderError(node.service, 'invalid-response', 'account history');
        return parsed.data;
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }
}
