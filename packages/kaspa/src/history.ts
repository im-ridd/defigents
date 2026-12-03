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
import type { KaspaApi, KaspaTx } from './api.ts';
import { KAS, KASPA_MAINNET } from './chain.ts';

const total = (values: readonly (number | bigint | null | undefined)[]): bigint =>
  values.reduce<bigint>((t, v) => t + BigInt(v ?? 0), 0n);

/**
 * What a Kaspa transaction did to one address (ADR 0025), UTXO like Bitcoin: coins received minus
 * coins spent. When every input is the address's, it paid the whole fee and the fee is kept apart.
 */
export function kaspaMovements(tx: KaspaTx, payload: string, source: string): LedgerTransaction {
  const address = apiAddress(payload);
  const inputs = tx.inputs ?? [];
  const outputs = tx.outputs ?? [];
  const spent = inputs.filter((i) => i.previous_outpoint_address === address);
  const received = outputs.filter((o) => o.script_public_key_address === address);
  const paidAll = spent.length > 0 && spent.length === inputs.length;
  const fee = paidAll
    ? total(inputs.map((i) => i.previous_outpoint_amount)) - total(outputs.map((o) => o.amount))
    : null;
  const delta =
    total(received.map((o) => o.amount)) - total(spent.map((i) => i.previous_outpoint_amount)) + (fee ?? 0n);
  const movements = delta === 0n ? [] : [{ assetId: KAS, delta }];
  const others =
    spent.length > 0 ? outputs.map((o) => o.script_public_key_address) : inputs.map((i) => i.previous_outpoint_address);
  const counterparty = others.find((a) => a !== undefined && a !== null && a !== address) ?? null;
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
const BACKFILL_PAGES_PER_STEP = 4;
const MAX_CATCH_UP_PAGES = 4;
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** Time read again when catching up: a transaction accepted late is found too. */
const REREAD_MS = 3_600_000;

const StateSchema = z.object({
  v: z.literal(1),
  /** Block time (ms) of the newest transaction read, null before the first. */
  newest: z.number().int().nullable(),
  /** Exclusive block time for going back; null before the first page. */
  cursor: z.number().int().nullable(),
  done: z.boolean(),
  checkedAt: z.number().nullable(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = { v: 1, newest: null, cursor: null, done: false, checkedAt: null };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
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
  readonly clock?: Clock | undefined;
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
  readonly backfillPages?: number | undefined;
}

/**
 * History of a Kaspa address (ADR 0025): pages from the newest going back, new transactions once
 * an hour. Only transactions accepted by the network count.
 */
export class KaspaHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: KaspaHistoryOptions;
  readonly #clock: Clock;

  constructor(options: KaspaHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === KASPA_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== KASPA_MAINNET || request.wallet.namespace !== 'kaspa') {
      throw new ProviderError(this.#options.api.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const payload = request.wallet.address;
    const state = parseState(request.state);
    const found = new Map<string, KaspaTx>();
    const now = this.#clock.now();
    const due = state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS;
    if (state.checkedAt !== null && due && state.newest !== null) await this.#catchUp(payload, state.newest, found);
    if (due) state.checkedAt = now;
    await this.#back(payload, state, found);
    const times = [...found.values()].map((t) => t.block_time);
    if (times.length > 0) state.newest = Math.max(state.newest ?? 0, ...times);
    const accepted = [...found.values()].filter((t) => t.is_accepted !== false);
    const known = await request.known(accepted.map((t) => t.transaction_id));
    const transactions = accepted
      .filter((t) => !known.has(t.transaction_id))
      .map((t) => kaspaMovements(t, payload, this.id));
    return {
      transactions,
      assets: transactions.length > 0 ? [kasInfo(this.id, new Date(now))] : [],
      state: JSON.stringify(state),
      complete: state.done,
    };
  }

  async #back(payload: string, state: SyncState, found: Map<string, KaspaTx>): Promise<void> {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    const pages = this.#options.backfillPages ?? BACKFILL_PAGES_PER_STEP;
    for (let i = 0; i < pages && !state.done; i++) {
      const page = await this.#options.api.transactions(payload, { limit, before: state.cursor ?? undefined });
      const { keep, next } = pageEdge(page, limit, 'back');
      for (const tx of keep) found.set(tx.transaction_id, tx);
      state.cursor = next;
      state.done = next === null;
    }
  }

  async #catchUp(payload: string, newest: number, found: Map<string, KaspaTx>): Promise<void> {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    let after: number | null = Math.max(newest - REREAD_MS, 0);
    for (let i = 0; i < MAX_CATCH_UP_PAGES && after !== null; i++) {
      const page = await this.#options.api.transactions(payload, { limit, after });
      const { keep, next } = pageEdge(page, limit, 'forward');
      for (const tx of keep) found.set(tx.transaction_id, tx);
      after = next;
    }
  }
}
