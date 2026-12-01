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
import { BITCOIN_MAINNET, BTC, BTC_DECIMALS, BTC_LOGO } from './chain.ts';
import { isExtendedKey, parseExtendedKey, type AccountKey } from './derivation.ts';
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

const StateSchema = z.object({
  v: z.literal(1),
  /** Used addresses only. */
  addresses: z.record(z.string(), AddressStateSchema),
  /** Extended keys: highest used index of the receive and change branches (-1: none). */
  lastUsed: z.tuple([z.number().int(), z.number().int()]),
  /** Last time new transactions were looked for (ms), null before the first time. */
  checkedAt: z.number().nullable(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = { v: 1, addresses: {}, lastUsed: [-1, -1], checkedAt: null };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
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
export function bitcoinMovements(tx: EsploraTx, mine: ReadonlySet<string>, source: string): LedgerTransaction {
  const isMine = (o: { scriptpubkey_address?: string | null | undefined }): boolean =>
    mine.has(o.scriptpubkey_address ?? '');
  const spent = tx.vin.flatMap((i) => (i.prevout && isMine(i.prevout) ? [i.prevout] : []));
  const paidAll = spent.length > 0 && spent.length === tx.vin.length;
  const fee = paidAll ? BigInt(tx.fee) : null;
  const delta = sum(tx.vout.filter(isMine)) - sum(spent) + (fee ?? 0n);
  const movements = delta === 0n ? [] : [{ assetId: BTC, delta }];
  const others =
    spent.length > 0
      ? tx.vout.filter((o) => !isMine(o))
      : tx.vin.flatMap((i) => (i.prevout && !isMine(i.prevout) ? [i.prevout] : []));
  return {
    chainId: BITCOIN_MAINNET,
    hash: tx.txid,
    blockNumber: BigInt(tx.status.block_height),
    timestamp: new Date(tx.status.block_time * 1000),
    status: 'success',
    movements,
    fee,
    feeAsset: BTC,
    counterparty: others.find((o) => o.scriptpubkey_address)?.scriptpubkey_address ?? null,
    kind: classifyTransaction('success', movements),
    complete: true,
    source,
  };
}

/** The addresses of a wallet: the address itself, or every derived one up to the gap of each branch. */
function walletAddresses(account: AccountKey | undefined, single: string, lastUsed: SyncState['lastUsed']): string[] {
  if (!account) return [single];
  const out: string[] = [];
  for (const branch of [0, 1] as const) {
    for (let index = 0; index <= lastUsed[branch] + GAP_LIMIT; index++) out.push(account.address(branch, index));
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

  constructor(options: EsploraHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === BITCOIN_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== BITCOIN_MAINNET || request.wallet.namespace !== 'bip122') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const wallet = request.wallet.address;
    const account = isExtendedKey(wallet) ? parseExtendedKey(wallet) : undefined;
    const state = parseState(request.state);
    const found = new Map<string, EsploraTx>();
    const now = this.#clock.now();
    if (state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS) {
      await this.#catchUp(account, wallet, state, found);
      state.checkedAt = now;
    }
    await this.#backfill(state, found);
    const mine = new Set(walletAddresses(account, wallet, state.lastUsed));
    const known = await request.known([...found.keys()]);
    const transactions = [...found.values()]
      .filter((tx) => !known.has(tx.txid))
      .map((tx) => bitcoinMovements(tx, mine, this.id));
    const assets =
      transactions.length > 0
        ? [
            {
              assetId: BTC,
              decimals: BTC_DECIMALS,
              symbol: 'BTC',
              name: 'Bitcoin',
              logoUrl: BTC_LOGO,
              provenance: { source: this.id, fetchedAt: new Date(now) },
            },
          ]
        : [];
    const complete = Object.values(state.addresses).every((a) => a.done);
    return { transactions, assets, state: JSON.stringify(state), complete };
  }

  /** New transactions of every address; for an extended key this also finds newly used addresses. */
  async #catchUp(
    account: AccountKey | undefined,
    single: string,
    state: SyncState,
    found: Map<string, EsploraTx>,
  ): Promise<void> {
    if (!account) {
      await this.#newer(single, state, found);
      return;
    }
    for (const branch of [0, 1] as const) {
      for (let index = 0; index <= state.lastUsed[branch] + GAP_LIMIT; index++) {
        if (index >= MAX_ADDRESSES_PER_BRANCH) {
          throw new ProviderError(this.#options.http.service, 'rejected', 'too many addresses to check');
        }
        if (await this.#newer(account.address(branch, index), state, found)) {
          state.lastUsed[branch] = Math.max(state.lastUsed[branch], index);
        }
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
