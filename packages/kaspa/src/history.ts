import {
  classifyTransaction,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock } from '@defigents/providers';
import { z } from 'zod';
import { apiAddress } from './address.ts';
import { kasInfo } from './adapters.ts';
import { isKaspaExtendedKey } from './derivation.ts';
import { KaspaScan } from './scan.ts';
import type { KaspaApi, KaspaTx } from './api.ts';
import { KAS, KASPA_MAINNET } from './chain.ts';

const total = (values: readonly (number | bigint | null | undefined)[]): bigint =>
  values.reduce<bigint>((t, v) => t + BigInt(v ?? 0), 0n);

/**
 * What a Kaspa transaction did to a wallet made of the addresses in `mine` (API form, with
 * `kaspa:`), ADR 0025, UTXO like Bitcoin: coins received minus coins spent, measured on all the
 * wallet's addresses together (a payment with change is one send). When every input is the
 * wallet's, it paid the whole fee and the fee is kept apart.
 */
export function kaspaMovements(tx: KaspaTx, mine: ReadonlySet<string>, source: string): LedgerTransaction {
  const isMine = (address: string | null | undefined): boolean => mine.has(address ?? '');
  const inputs = tx.inputs ?? [];
  const outputs = tx.outputs ?? [];
  const spent = inputs.filter((i) => isMine(i.previous_outpoint_address));
  const received = outputs.filter((o) => isMine(o.script_public_key_address));
  const paidAll = spent.length > 0 && spent.length === inputs.length;
  const fee = paidAll
    ? total(inputs.map((i) => i.previous_outpoint_amount)) - total(outputs.map((o) => o.amount))
    : null;
  const delta =
    total(received.map((o) => o.amount)) - total(spent.map((i) => i.previous_outpoint_amount)) + (fee ?? 0n);
  const movements = delta === 0n ? [] : [{ assetId: KAS, delta }];
  const others =
    spent.length > 0 ? outputs.map((o) => o.script_public_key_address) : inputs.map((i) => i.previous_outpoint_address);
  const counterparty = others.find((a) => a !== undefined && a !== null && !isMine(a)) ?? null;
  return {
    chainId: KASPA_MAINNET,
    hash: tx.transaction_id,
    blockNumber: BigInt(tx.accepting_block_blue_score ?? 0),
    timestamp: new Date(tx.block_time),
    status: 'success',
    movements,
    fee,
    feeAsset: KAS,
    counterparty,
    kind: classifyTransaction('success', movements),
    complete: true,
    source,
  };
}

const PAGE_SIZE = 50;
/** Older pages per step, over all the wallet's addresses. */
const BACKFILL_PAGES_PER_STEP = 4;
const MAX_CATCH_UP_PAGES = 4;
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** Time read again when catching up: a transaction accepted late is found too. */
const REREAD_MS = 3_600_000;

const StreamSchema = z.object({
  /** Block time (ms) of the newest transaction read, null before the first. */
  newest: z.number().int().nullable(),
  /** Exclusive block time for going back; null before the first page. */
  cursor: z.number().int().nullable(),
  done: z.boolean(),
});
type Stream = z.infer<typeof StreamSchema>;
const StateSchema = z.object({
  v: z.literal(2),
  /** One list per used address (payload without `kaspa:`): one for a plain address. */
  streams: z.record(z.string(), StreamSchema),
  checkedAt: z.number().nullable(),
});
type SyncState = z.infer<typeof StateSchema>;
/** Before extended keys: one address, its stream at the top level. */
const V1StateSchema = StreamSchema.extend({ v: z.literal(1), checkedAt: z.number().nullable() });

function parseState(raw: string | undefined, wallet: string): SyncState {
  const single = !isKaspaExtendedKey(wallet);
  const initial: SyncState = {
    v: 2,
    streams: single ? { [wallet]: { newest: null, cursor: null, done: false } } : {},
    checkedAt: null,
  };
  if (raw === undefined) return initial;
  try {
    const json: unknown = JSON.parse(raw);
    const current = StateSchema.safeParse(json);
    if (current.success) return current.data;
    const v1 = V1StateSchema.safeParse(json);
    if (!v1.success || !single) return initial;
    const { newest, cursor, done, checkedAt } = v1.data;
    return { v: 2, streams: { [wallet]: { newest, cursor, done } }, checkedAt };
  } catch {
    return initial;
  }
}

/**
 * A full page may cut through transactions of the same block time: those of the page's edge are
 * left for the next page, which starts at that time again. `edge` is the lowest time going back,
 * the highest going forward.
 */
export function pageEdge(
  page: readonly KaspaTx[],
  limit: number,
  direction: 'back' | 'forward',
): { keep: KaspaTx[]; next: number | null } {
  if (page.length < limit) return { keep: [...page], next: null };
  const times = page.map((t) => t.block_time);
  const edge = direction === 'back' ? Math.min(...times) : Math.max(...times);
  // A whole page of one time (never seen for one address): go on past it.
  if (times.every((t) => t === edge)) return { keep: [...page], next: edge };
  const inside = (t: KaspaTx): boolean => (direction === 'back' ? t.block_time > edge : t.block_time < edge);
  return { keep: page.filter(inside), next: direction === 'back' ? edge + 1 : edge - 1 };
}

export interface KaspaHistoryOptions {
  readonly id: string;
  readonly api: KaspaApi;
  /** The scan shared with the balance adapters, for extended keys. */
  readonly scan?: KaspaScan | undefined;
  readonly clock?: Clock | undefined;
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
  readonly backfillPages?: number | undefined;
}

/**
 * History of a Kaspa wallet (ADR 0025): for each used address (one, or those of an extended key)
 * pages from the newest going back; new transactions once an hour, only on addresses whose last
 * transaction is newer than what was read. Each transaction is measured on all the wallet's
 * addresses together. Only transactions accepted by the network count.
 */
export class KaspaHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: KaspaHistoryOptions;
  readonly #clock: Clock;
  readonly #scan: KaspaScan;

  constructor(options: KaspaHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
    this.#scan = options.scan ?? new KaspaScan(options.api);
  }

  supportsChain(chain: ChainId): boolean {
    return chain === KASPA_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== KASPA_MAINNET || request.wallet.namespace !== 'kaspa') {
      throw new ProviderError(this.#options.api.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const wallet = request.wallet.address;
    const state = parseState(request.state, wallet);
    const found = new Map<string, KaspaTx>();
    const now = this.#clock.now();
    if (state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS) {
      await this.#catchUpAll(wallet, state, found, now);
      state.checkedAt = now;
    }
    await this.#backfill(state, found);
    const mine = new Set(Object.keys(state.streams).map(apiAddress));
    const accepted = [...found.values()].filter((t) => t.is_accepted !== false);
    const known = await request.known(accepted.map((t) => t.transaction_id));
    const transactions = accepted
      .filter((t) => !known.has(t.transaction_id))
      .map((t) => kaspaMovements(t, mine, this.id));
    return {
      transactions,
      assets: transactions.length > 0 ? [kasInfo(this.id, new Date(now))] : [],
      state: JSON.stringify(state),
      complete: Object.values(state.streams).every((s) => s.done),
    };
  }

  /**
   * New transactions of the addresses already read (a plain address always; an extended key's when
   * its last transaction is newer), and the extended key's newly used addresses.
   */
  async #catchUpAll(wallet: string, state: SyncState, found: Map<string, KaspaTx>, now: number): Promise<void> {
    const extended = isKaspaExtendedKey(wallet);
    const used = extended ? await this.#scan.used(wallet, now) : [];
    const lastTx = new Map(used.map((u) => [u.payload, u.lastTx]));
    for (const u of used) state.streams[u.payload] ??= { newest: null, cursor: null, done: false };
    for (const [payload, stream] of Object.entries(state.streams)) {
      if (stream.newest === null) continue;
      const last = lastTx.get(payload);
      if (extended && last !== undefined && last !== null && last <= stream.newest) continue;
      await this.#catchUp(payload, stream, found);
    }
  }

  async #catchUp(payload: string, stream: Stream, found: Map<string, KaspaTx>): Promise<void> {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    let after: number | null = Math.max((stream.newest ?? 0) - REREAD_MS, 0);
    for (let i = 0; i < MAX_CATCH_UP_PAGES && after !== null; i++) {
      const page = await this.#options.api.transactions(payload, { limit, after });
      const { keep, next } = pageEdge(page, limit, 'forward');
      for (const tx of keep) {
        found.set(tx.transaction_id, tx);
        stream.newest = Math.max(stream.newest ?? 0, tx.block_time);
      }
      after = next;
    }
  }

  /** Older pages of the addresses not read to the end, within the step's budget. */
  async #backfill(state: SyncState, found: Map<string, KaspaTx>): Promise<void> {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    let budget = this.#options.backfillPages ?? BACKFILL_PAGES_PER_STEP;
    for (const [payload, stream] of Object.entries(state.streams)) {
      while (!stream.done && budget > 0) {
        budget--;
        const page = await this.#options.api.transactions(payload, { limit, before: stream.cursor ?? undefined });
        const { keep, next } = pageEdge(page, limit, 'back');
        for (const tx of keep) {
          found.set(tx.transaction_id, tx);
          stream.newest = Math.max(stream.newest ?? 0, tx.block_time);
        }
        stream.cursor = next;
        stream.done = next === null;
      }
      if (budget === 0) return;
    }
  }
}
