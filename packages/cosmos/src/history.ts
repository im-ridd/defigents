import {
  classifyTransaction,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerKind,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock } from '@defigents/providers';
import { z } from 'zod';
import { cosmosChainOf, moduleAddress } from './address.ts';
import { coinInfo } from './adapters.ts';
import type { CosmosChain } from './chain.ts';
import type { CosmosArchive } from './crypto-org-explorer.ts';
import type { CosmosLcd, CosmosTx } from './lcd.ts';

interface Transfer {
  readonly sender: string;
  readonly recipient: string;
  /** Base units of the chain's coin (other denominations are left out). */
  readonly amount: bigint;
  /** Set on transfers made by a message; the fee is taken before the messages, without it. */
  readonly message: boolean;
}

/** The chain's coin in an SDK amount list (`1500uatom,20ibc/27…`). */
function coinAmount(text: string, denom: string): bigint {
  let total = 0n;
  for (const part of text.split(',')) {
    const coin = part.trim();
    const value = coin.slice(0, coin.length - denom.length);
    if (coin.endsWith(denom) && /^\d+$/.test(value)) total += BigInt(value);
  }
  return total;
}

/**
 * The `transfer` events of a transaction. Older SDKs put several transfers in one event: a key seen
 * again starts the next one.
 */
export function transfersOf(tx: CosmosTx, denom: string): Transfer[] {
  const out: Transfer[] = [];
  for (const event of tx.events.filter((e) => e.type === 'transfer')) {
    let current = new Map<string, string>();
    const flush = (): void => {
      const sender = current.get('sender');
      const recipient = current.get('recipient');
      const value = current.get('amount');
      if (sender && recipient && value) {
        out.push({ sender, recipient, amount: coinAmount(value, denom), message: current.has('msg_index') });
      }
    };
    for (const { key, value } of event.attributes) {
      if (current.has(key) && key !== 'msg_index') {
        flush();
        current = new Map();
      }
      current.set(key, value ?? '');
    }
    flush();
  }
  return out.filter((t) => t.amount > 0n);
}

/** Module accounts of a chain the history reads specially. */
export interface ModuleAccounts {
  /** Staking pools: coins moved there are still the wallet's (delegated or unbonding). */
  readonly internal: ReadonlySet<string>;
  /** Pays staking rewards and commissions. */
  readonly distribution: string;
  readonly feeCollector: string;
}

export function moduleAccounts(chain: CosmosChain): ModuleAccounts {
  return {
    internal: new Set([moduleAddress(chain, 'bonded_tokens_pool'), moduleAddress(chain, 'not_bonded_tokens_pool')]),
    distribution: moduleAddress(chain, 'distribution'),
    feeCollector: moduleAddress(chain, 'fee_collector'),
  };
}

const STAKING_MESSAGE = /\.(staking|distribution)\./;

function kindOf(
  tx: CosmosTx,
  movements: LedgerTransaction['movements'],
  flows: readonly Transfer[],
  modules: ModuleAccounts,
): LedgerKind {
  if (tx.code !== 0) return 'failed';
  const delta = movements[0]?.delta ?? 0n;
  // Rewards and commissions claimed, also those paid out when a delegation changes.
  if (delta > 0n && flows.every((f) => f.sender === modules.distribution)) return 'reward';
  if (delta === 0n && tx.tx.body.messages.some((m) => STAKING_MESSAGE.test(m['@type']))) return 'stake';
  return classifyTransaction('success', movements);
}

/**
 * What a Cosmos transaction did to the wallet's coin (ADR 0024): coins received minus coins sent
 * by its messages. Coins moved to and from the staking pools stay the wallet's (they are counted in
 * its balance), so delegating moves nothing and claiming rewards is a reward. The fee is what the
 * wallet paid before the messages ran.
 */
export function cosmosMovements(
  tx: CosmosTx,
  address: string,
  chain: CosmosChain,
  modules: ModuleAccounts,
  source: string,
): LedgerTransaction {
  const transfers = transfersOf(tx, chain.denom);
  // Without `msg_index` anywhere: a failed transaction (its messages moved nothing) or an older SDK,
  // where the fee is what goes to the fee collector.
  const tagged = transfers.some((t) => t.message);
  const isFee = (t: Transfer): boolean => {
    if (tagged) return !t.message;
    return tx.code !== 0 || t.recipient === modules.feeCollector;
  };
  const fees = transfers.filter((t) => isFee(t) && t.sender === address);
  const fee = fees.reduce((total, t) => total + t.amount, 0n);
  const flows = transfers
    .filter((t) => !isFee(t))
    .filter((t) => (t.sender === address) !== (t.recipient === address))
    .filter((t) => !modules.internal.has(t.sender === address ? t.recipient : t.sender))
    .map((t) => (t.recipient === address ? t : { ...t, amount: -t.amount }));
  const succeeded = tx.code === 0;
  const delta = succeeded ? flows.reduce((total, f) => total + f.amount, 0n) : 0n;
  const movements = delta === 0n ? [] : [{ assetId: chain.native, delta }];
  const other = flows.find((f) => f.sender !== modules.distribution);
  let counterparty: string | null = null;
  if (other) counterparty = other.amount > 0n ? other.sender : other.recipient;
  return {
    chainId: chain.chainId,
    hash: tx.txhash,
    blockNumber: BigInt(tx.height),
    timestamp: new Date(tx.timestamp),
    status: succeeded ? 'success' : 'failed',
    movements,
    fee: fees.length > 0 ? fee : null,
    feeAsset: chain.native,
    counterparty,
    kind: kindOf(tx, movements, flows, modules),
    complete: true,
    source,
  };
}

/** Transactions per search page. */
const PAGE_SIZE = 25;
/** Older pages per step and per search. */
const BACKFILL_PAGES_PER_STEP = 2;
/** Pages of new transactions per step at most. */
const MAX_CATCH_UP_PAGES = 4;
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** Blocks read again when catching up (about a minute): a block replaced since is read anew. */
const REREAD_BLOCKS = 10;
/** Archive pages per step, once the node's part is read. */
const ARCHIVE_PAGES_PER_STEP = 3;

const SearchState = z.object({
  /** Exclusive upper height for going back; null before the first page. */
  cursor: z.number().int().nullable(),
  done: z.boolean(),
});
const StateSchema = z.object({
  v: z.literal(1),
  newest: z.number().int().nullable(),
  checkedAt: z.number().nullable(),
  sender: SearchState,
  recipient: SearchState,
  /** The archive's pages, oldest first: the next one to read. Absent in states saved before it. */
  archive: z.object({ page: z.number().int().positive(), done: z.boolean() }).optional(),
});
type SyncState = z.infer<typeof StateSchema>;
type Side = 'sender' | 'recipient';
const SIDES: readonly Side[] = ['sender', 'recipient'];

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = {
    v: 1,
    newest: null,
    checkedAt: null,
    sender: { cursor: null, done: false },
    recipient: { cursor: null, done: false },
  };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
  } catch {
    return initial;
  }
}

/**
 * Where to go on after a page read newest first: a full page may end inside a block, so that block
 * is read again with the next page (its transactions are kept from there).
 */
export function afterPage(page: readonly CosmosTx[], limit: number): { keep: CosmosTx[]; cursor: number | null } {
  if (page.length < limit) return { keep: [...page], cursor: null };
  const heights = page.map((t) => Number(t.height));
  const lowest = Math.min(...heights);
  // A whole page of one block (never seen for one wallet): go on below it.
  if (heights.every((h) => h === lowest)) return { keep: [...page], cursor: lowest };
  return { keep: page.filter((t) => Number(t.height) > lowest), cursor: lowest + 1 };
}

export interface CosmosHistoryOptions {
  /** Adapter id, e.g. `cosmoshub-history`. */
  readonly id: string;
  /** Endpoints that accept height ranges in searches, in order of preference. */
  readonly lcd: CosmosLcd;
  readonly clock?: Clock | undefined;
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
  readonly backfillPages?: number | undefined;
  /** Where the transactions older than the node keeps are read, when there is such a source. */
  readonly archive?: CosmosArchive | undefined;
  readonly archivePages?: number | undefined;
}

/**
 * History of a Cosmos SDK wallet from an LCD's transaction search (ADR 0024): transfers sent and
 * received, newest first, then older pages a few at a time down to the oldest the node keeps
 * (public nodes keep a few months: older balances are rebuilt from there and marked). With an
 * archive (Cronos POS), the rest is read from it afterwards, oldest first; what the node already
 * gave is not read twice.
 */
export class CosmosHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: CosmosHistoryOptions;
  readonly #chain: CosmosChain;
  readonly #modules: ModuleAccounts;
  readonly #clock: Clock;

  constructor(options: CosmosHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#chain = options.lcd.chain;
    this.#modules = moduleAccounts(this.#chain);
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#chain.chainId;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const address = request.wallet.address;
    if (
      request.chain !== this.#chain.chainId ||
      request.wallet.namespace !== 'cosmos' ||
      cosmosChainOf(address)?.chainId !== this.#chain.chainId
    ) {
      throw new ProviderError(this.#options.lcd.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const state = parseState(request.state);
    const found = new Map<string, CosmosTx>();
    const now = this.#clock.now();
    // The first step starts from the newest transactions going back; later ones look for new ones hourly.
    const due = state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS;
    if (state.checkedAt !== null && due) {
      for (const side of SIDES) await this.#catchUp(address, side, state.newest ?? 0, found);
    }
    if (due) state.checkedAt = now;
    for (const side of SIDES) {
      await this.#back(address, side, state, found, this.#options.backfillPages ?? BACKFILL_PAGES_PER_STEP);
    }
    const heights = [...found.values()].map((t) => Number(t.height));
    if (heights.length > 0) state.newest = Math.max(state.newest ?? 0, ...heights);
    const nodeDone = state.sender.done && state.recipient.done;
    const archived = nodeDone ? await this.#archive(address, state, found) : [];
    const known = await request.known([...found.keys(), ...archived.map((t) => t.hash)]);
    const transactions = [
      ...[...found.values()]
        .filter((t) => !known.has(t.txhash))
        .map((t) => cosmosMovements(t, address, this.#chain, this.#modules, this.id)),
      ...archived.filter((t) => !known.has(t.hash) && !found.has(t.hash)),
    ];
    return {
      transactions,
      assets: transactions.length > 0 ? [coinInfo(this.#chain, this.id, new Date(now))] : [],
      state: JSON.stringify(state),
      complete: nodeDone && (this.#options.archive === undefined || state.archive?.done === true),
    };
  }

  /** The archive's next pages, oldest first, until its last page. */
  async #archive(address: string, state: SyncState, found: ReadonlyMap<string, CosmosTx>) {
    const archive = this.#options.archive;
    if (archive === undefined) return [];
    const out: LedgerTransaction[] = [];
    const pages = this.#options.archivePages ?? ARCHIVE_PAGES_PER_STEP;
    for (let i = 0; i < pages && state.archive?.done !== true; i++) {
      const page = state.archive?.page ?? 1;
      const read = await archive.page(address, page, this.id);
      out.push(...read.transactions.filter((t) => !found.has(t.hash)));
      state.archive = read.last ? { page, done: true } : { page: page + 1, done: false };
    }
    return out;
  }

  #query(address: string, side: Side, height?: string): string {
    const base = `transfer.${side}='${address}'`;
    return height === undefined ? base : `${base} AND tx.height${height}`;
  }

  /** Going back, newest first, below the side's cursor, up to `pages` pages. */
  async #back(address: string, side: Side, state: SyncState, found: Map<string, CosmosTx>, pages: number) {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    for (let i = 0; i < pages && !state[side].done; i++) {
      const { cursor } = state[side];
      const query = this.#query(address, side, cursor === null ? undefined : `<${String(cursor)}`);
      const page = await this.#options.lcd.searchTxs(query, { limit, page: 1, order: 'desc' });
      const next = afterPage(page, limit);
      for (const tx of next.keep) found.set(tx.txhash, tx);
      state[side] = { cursor: next.cursor, done: next.cursor === null };
    }
  }

  /** New transactions since the newest read (a few blocks back included), oldest first. */
  async #catchUp(address: string, side: Side, newest: number, found: Map<string, CosmosTx>) {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    const query = this.#query(address, side, `>${String(Math.max(newest - REREAD_BLOCKS, 0))}`);
    for (let page = 1; page <= MAX_CATCH_UP_PAGES; page++) {
      const txs = await this.#options.lcd.searchTxs(query, { limit, page, order: 'asc' });
      for (const tx of txs) found.set(tx.txhash, tx);
      if (txs.length < limit) return;
    }
  }
}
