import {
  classifyTransaction,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { accountKeys, isExtendedKey, type AccountKey, type ScriptType } from './derivation.ts';
import { BITCOIN, type UtxoNetwork } from './network.ts';
import { GAP_LIMIT } from './esplora.ts';

/** Older pages (25 transactions each, fixed by Esplora) read per step, over all the addresses. */
const BACKFILL_PAGES_PER_STEP = 10;
/**
 * New transactions are looked for at most this often: for an extended key that is one call per
 * used address plus the gap of each branch, the same cost as a balance scan.
 */
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** Safety stop for very active extended keys, as in the balance scan. */
const MAX_ADDRESSES_PER_BRANCH = 500;

const Sats = z.number().int().nonnegative();
const OutputSchema = z.object({ scriptpubkey_address: z.string().nullish(), value: Sats });
const TxSchema = z.object({
  txid: z.string().regex(/^[0-9a-f]{64}$/),
  vin: z.array(z.object({ prevout: OutputSchema.nullish(), is_coinbase: z.boolean().nullish() })),
  vout: z.array(OutputSchema),
  fee: Sats,
  status: z.object({ block_height: z.number().int().nonnegative(), block_time: z.number().int().nonnegative() }),
});
export type EsploraTx = z.infer<typeof TxSchema>;
const PageSchema = z.array(TxSchema);

const AddressStateSchema = z.object({
  /** Newest transaction read: catching up stops there (or below its height, after a reorg). */
  newest: z.object({ txid: z.string(), height: z.number().int() }),
  /** Oldest transaction read: going back continues after it. */
  oldest: z.string(),
  done: z.boolean(),
});
type AddressState = z.infer<typeof AddressStateSchema>;

const Branches = z.tuple([z.number().int(), z.number().int()]);
type Branches = z.infer<typeof Branches>;
const Common = {
  /** Used addresses only. */
  addresses: z.record(z.string(), AddressStateSchema),
  /** Last time new transactions were looked for (ms), null before the first time. */
  checkedAt: z.number().nullable(),
};
const StateSchema = z.object({
  v: z.literal(2),
  ...Common,
  /** Extended keys, per script type: highest used index of the receive and change branches (-1: none). */
  lastUsed: z.record(z.string(), Branches),
});
type SyncState = z.infer<typeof StateSchema>;
/** Before every script type of an `xpub` was read: one pair of branches, for the prefix's old meaning. */
const StateV1Schema = z.object({ v: z.literal(1), ...Common, lastUsed: Branches });
const V1_SCRIPT: Readonly<Record<string, ScriptType>> = { xpub: 'p2pkh', ypub: 'p2sh-p2wpkh', zpub: 'p2wpkh' };
const NONE: Branches = [-1, -1];

function parseState(raw: string | undefined, wallet: string): SyncState {
  const initial: SyncState = { v: 2, addresses: {}, lastUsed: {}, checkedAt: null };
  if (raw === undefined) return initial;
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = StateSchema.safeParse(json);
    if (parsed.success) return parsed.data;
    const old = StateV1Schema.safeParse(json);
    if (!old.success) return initial;
    const script = V1_SCRIPT[wallet.slice(0, 4)];
    return { ...old.data, v: 2, lastUsed: script ? { [script]: old.data.lastUsed } : {} };
  } catch {
    return initial;
  }
}

const sum = (outputs: readonly { value: number }[]): bigint => outputs.reduce((t, o) => t + BigInt(o.value), 0n);

/**
 * What a Bitcoin transaction did to a wallet made of the addresses in `mine` (ADR 0017): coins
 * received minus coins spent, exact. When every input is the wallet's, the wallet paid the whole
 * fee and it is kept apart; when only some are (a coinjoin), the share of the fee cannot be told
 * and stays inside the movement.
 */
export function bitcoinMovements(
  tx: EsploraTx,
  mine: ReadonlySet<string>,
  source: string,
  network: UtxoNetwork = BITCOIN,
): LedgerTransaction {
  const isMine = (o: { scriptpubkey_address?: string | null | undefined }): boolean =>
    mine.has(o.scriptpubkey_address ?? '');
  const spent = tx.vin.flatMap((i) => (i.prevout && isMine(i.prevout) ? [i.prevout] : []));
  const paidAll = spent.length > 0 && spent.length === tx.vin.length;
  const fee = paidAll ? BigInt(tx.fee) : null;
  const delta = sum(tx.vout.filter(isMine)) - sum(spent) + (fee ?? 0n);
  const movements = delta === 0n ? [] : [{ assetId: network.native, delta }];
  const others =
    spent.length > 0
      ? tx.vout.filter((o) => !isMine(o))
      : tx.vin.flatMap((i) => (i.prevout && !isMine(i.prevout) ? [i.prevout] : []));
  return {
    chainId: network.chainId,
    hash: tx.txid,
    blockNumber: BigInt(tx.status.block_height),
    timestamp: new Date(tx.status.block_time * 1000),
    status: 'success',
    movements,
    fee,
    feeAsset: network.native,
    counterparty: others.find((o) => o.scriptpubkey_address)?.scriptpubkey_address ?? null,
    kind: classifyTransaction('success', movements),
    complete: true,
    source,
  };
}

/** The addresses of a wallet: the address itself, or every derived one up to the gap of each branch. */
function walletAddresses(accounts: readonly AccountKey[], single: string, lastUsed: SyncState['lastUsed']): string[] {
  if (accounts.length === 0) return [single];
  const out: string[] = [];
  for (const account of accounts) {
    const used = lastUsed[account.script] ?? NONE;
    for (const branch of [0, 1] as const) {
      for (let index = 0; index <= used[branch] + GAP_LIMIT; index++) out.push(account.address(branch, index));
    }
  }
  return out;
}

export interface EsploraHistoryOptions {
  /** Adapter id, e.g. `blockstream-history`. */
  readonly id: string;
  readonly http: HttpClient;
  /** API base URL, e.g. https://blockstream.info/api */
  readonly baseUrl: string;
  readonly clock?: Clock | undefined;
  /** Older pages per step; smaller in fixtures. */
  readonly backfillPages?: number | undefined;
  /** The chain the API serves: Bitcoin by default, Litecoin for litecoinspace.org. */
  readonly network?: UtxoNetwork | undefined;
}

/**
 * Bitcoin history from an Esplora API (ADR 0017): confirmed transactions of each address, newest
 * first. An extended key is walked like the balance scan (every used address plus the gap), then
 * each transaction is measured on all the wallet's addresses together, so a payment with change
 * is one send, not a send and a receive.
 */
export class EsploraHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: EsploraHistoryOptions;
  readonly #clock: Clock;
  readonly #network: UtxoNetwork;

  constructor(options: EsploraHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
    this.#network = options.network ?? BITCOIN;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#network.chainId;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== this.#network.chainId || request.wallet.namespace !== 'bip122') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const wallet = request.wallet.address;
    const network = this.#network;
    const accounts = isExtendedKey(wallet, network) ? accountKeys(wallet, network) : [];
    const state = parseState(request.state, wallet);
    const found = new Map<string, EsploraTx>();
    const now = this.#clock.now();
    if (state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS) {
      await this.#catchUp(accounts, wallet, state, found);
      state.checkedAt = now;
    }
    await this.#backfill(state, found);
    const mine = new Set(walletAddresses(accounts, wallet, state.lastUsed));
    const known = await request.known([...found.keys()]);
    const transactions = [...found.values()]
      .filter((tx) => !known.has(tx.txid))
      .map((tx) => bitcoinMovements(tx, mine, this.id, network));
    const { native, decimals, symbol, name, logoUrl } = network;
    const provenance = { source: this.id, fetchedAt: new Date(now) };
    const assets = transactions.length > 0 ? [{ assetId: native, decimals, symbol, name, logoUrl, provenance }] : [];
    const complete = Object.values(state.addresses).every((a) => a.done);
    return { transactions, assets, state: JSON.stringify(state), complete };
  }

  /** New transactions of every address; for an extended key this also finds newly used addresses. */
  async #catchUp(
    accounts: readonly AccountKey[],
    single: string,
    state: SyncState,
    found: Map<string, EsploraTx>,
  ): Promise<void> {
    if (accounts.length === 0) {
      await this.#newer(single, state, found);
      return;
    }
    for (const account of accounts) {
      const used: Branches = [...(state.lastUsed[account.script] ?? NONE)];
      for (const branch of [0, 1] as const) {
        // No wallet makes change before receiving: an unused script type costs one branch.
        if (branch === 1 && used[0] < 0 && used[1] < 0) break;
        await this.#walkBranch(account, branch, used, state, found);
      }
      if (used[0] >= 0 || used[1] >= 0) state.lastUsed[account.script] = used;
    }
  }

  async #walkBranch(
    account: AccountKey,
    branch: 0 | 1,
    used: Branches,
    state: SyncState,
    found: Map<string, EsploraTx>,
  ): Promise<void> {
    for (let index = 0; index <= used[branch] + GAP_LIMIT; index++) {
      if (index >= MAX_ADDRESSES_PER_BRANCH) {
        throw new ProviderError(this.#options.http.service, 'rejected', 'too many addresses to check');
      }
      if (await this.#newer(account.address(branch, index), state, found)) {
        used[branch] = Math.max(used[branch], index);
      }
    }
  }

  /**
   * Transactions newer than the last ones read for the address, page after page; only the first
   * page for an address seen for the first time (the rest comes going back). True if it is used.
   */
  async #newer(address: string, state: SyncState, found: Map<string, EsploraTx>): Promise<boolean> {
    const entry = state.addresses[address];
    const fresh: EsploraTx[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.#page(address, after);
      const stop = entry ? page.findIndex((tx) => reached(tx, entry)) : -1;
      const newer = stop < 0 ? page : page.slice(0, stop);
      fresh.push(...newer);
      if (!entry || page.length === 0 || newer.length < page.length) break;
      after = page.at(-1)?.txid;
    }
    for (const tx of fresh) found.set(tx.txid, tx);
    const [first] = fresh;
    if (first) {
      const newest = { txid: first.txid, height: first.status.block_height };
      state.addresses[address] = entry
        ? { ...entry, newest }
        : { newest, oldest: fresh.at(-1)?.txid ?? first.txid, done: false };
    }
    return state.addresses[address] !== undefined;
  }

  /** Older pages of the addresses not read to the end, within the step's budget. */
  async #backfill(state: SyncState, found: Map<string, EsploraTx>): Promise<void> {
    let budget = this.#options.backfillPages ?? BACKFILL_PAGES_PER_STEP;
    for (const [address, entry] of Object.entries(state.addresses)) {
      let current = entry;
      while (!current.done && budget > 0) {
        budget--;
        const page = await this.#page(address, current.oldest);
        for (const tx of page) found.set(tx.txid, tx);
        current = { ...current, oldest: page.at(-1)?.txid ?? current.oldest, done: page.length === 0 };
      }
      state.addresses[address] = current;
      if (budget === 0) return;
    }
  }

  async #page(address: string, after: string | undefined): Promise<EsploraTx[]> {
    const base = `${this.#options.baseUrl}/address/${encodeURIComponent(address)}/txs/chain`;
    const raw = await this.#options.http.json({ url: after === undefined ? base : `${base}/${after}` });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success)
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'address transactions');
    return parsed.data;
  }
}

/** True once paging reaches the newest transaction already read, or a block below it (reorg). */
function reached(tx: EsploraTx, entry: AddressState): boolean {
  return tx.txid === entry.newest.txid || tx.status.block_height < entry.newest.height;
}
