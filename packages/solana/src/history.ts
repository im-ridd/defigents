import {
  classifyTransaction,
  netMovements,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { SOL, SOLANA_MAINNET, splToken } from './chain.ts';

/** Signatures per query, and transactions rebuilt per step (one RPC call each). */
export const SOLANA_HISTORY_PAGE = 50;
/** New signatures read per step at most, page after page, before going back in time. */
const CATCH_UP_PAGES = 5;

/**
 * Newest transaction format the adapter reads: version 1 transactions exist on mainnet (seen
 * 2026-12-01), and a lower value makes the RPC refuse them.
 */
const MAX_TRANSACTION_VERSION = 1;

/** Lamports can exceed 2^53: with `preciseIntegers` they arrive as bigint. */
const Integer = z.union([z.number().int(), z.bigint()]);

const SignaturesSchema = z.array(z.object({ signature: z.string(), slot: z.number().int() }));

const TokenBalanceSchema = z.object({
  accountIndex: z.number().int(),
  mint: z.string(),
  owner: z.string().nullish(),
  uiTokenAmount: z.object({ amount: z.string().regex(/^\d+$/) }),
});

const TransactionSchema = z.object({
  slot: z.number().int(),
  blockTime: z.number().int().nullish(),
  meta: z.object({
    err: z.unknown().nullish(),
    fee: Integer,
    preBalances: z.array(Integer),
    postBalances: z.array(Integer),
    preTokenBalances: z.array(TokenBalanceSchema).nullish(),
    postTokenBalances: z.array(TokenBalanceSchema).nullish(),
  }),
  transaction: z.object({
    signatures: z.array(z.string()),
    message: z.object({ accountKeys: z.array(z.object({ pubkey: z.string(), signer: z.boolean() })) }),
  }),
});
export type SolanaTransaction = z.infer<typeof TransactionSchema>;

const StateSchema = z.object({
  v: z.literal(1),
  /** Newest signature already read: catching up stops there. */
  newest: z.string().nullable(),
  /** Oldest signature read so far: going back starts there. */
  oldest: z.string().nullable(),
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

function tokenDeltas(owner: string, tx: SolanaTransaction): LedgerMovement[] {
  const deltas: LedgerMovement[] = [];
  for (const b of tx.meta.preTokenBalances ?? []) {
    if (b.owner === owner) deltas.push({ assetId: splToken(b.mint), delta: -BigInt(b.uiTokenAmount.amount) });
  }
  for (const b of tx.meta.postTokenBalances ?? []) {
    if (b.owner === owner) deltas.push({ assetId: splToken(b.mint), delta: BigInt(b.uiTokenAmount.amount) });
  }
  return deltas;
}

/**
 * What a Solana transaction did to a wallet, exactly: the runtime records every account's balance
 * before and after (SOL and tokens), so the movement is the difference (ADR 0017). The fee is paid
 * by the first signer; for that signer it is kept apart from the SOL movement.
 */
export function solanaMovements(owner: string, tx: SolanaTransaction, source: string): LedgerTransaction {
  const keys = tx.transaction.message.accountKeys;
  const index = keys.findIndex((k) => k.pubkey === owner);
  const payer = keys[0]?.pubkey === owner;
  const fee = payer ? BigInt(tx.meta.fee) : null;
  const deltas = tokenDeltas(owner, tx);
  if (index >= 0) {
    const sol = BigInt(tx.meta.postBalances[index] ?? 0) - BigInt(tx.meta.preBalances[index] ?? 0);
    deltas.push({ assetId: SOL, delta: sol + (fee ?? 0n) });
  }
  const movements = netMovements(deltas);
  const status = tx.meta.err === null || tx.meta.err === undefined ? 'success' : 'failed';
  return {
    chainId: SOLANA_MAINNET,
    hash: tx.transaction.signatures[0] ?? '',
    blockNumber: BigInt(tx.slot),
    timestamp: new Date((tx.blockTime ?? 0) * 1000),
    status,
    movements,
    fee,
    feeAsset: SOL,
    counterparty: payer ? null : (keys[0]?.pubkey ?? null),
    kind: classifyTransaction(status, movements),
    complete: true,
    source,
  };
}

export interface SolanaHistoryOptions {
  /** Adapter id, e.g. `helius-history`. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly url: string;
  /** Signatures per query; smaller in fixtures. */
  readonly pageSize?: number | undefined;
}

/**
 * Solana history via RPC (ADR 0017): signatures of the wallet, newest first, then each transaction
 * with its balances before and after. Each step catches up with new signatures, then reads one
 * more page backwards.
 */
export class SolanaHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: SolanaHistoryOptions;

  constructor(options: SolanaHistoryOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== SOLANA_MAINNET || request.wallet.namespace !== 'solana') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address;
    const state = parseState(request.state) ?? { v: 1 as const, newest: null, oldest: null, done: false };
    const fresh = state.newest === null ? [] : await this.#catchUp(owner, state.newest);
    const older = state.done ? [] : await this.#signatures(owner, { before: state.oldest ?? undefined });
    const signatures = [...new Set([...fresh, ...older])];
    const known = await request.known(signatures);
    const transactions: LedgerTransaction[] = [];
    for (const signature of signatures) {
      if (!known.has(signature)) transactions.push(await this.#transaction(owner, signature));
    }
    const next: SyncState = {
      v: 1,
      newest: fresh[0] ?? state.newest ?? older[0] ?? null,
      oldest: older.at(-1) ?? state.oldest,
      done: state.done || older.length < this.#page(),
    };
    return { transactions, assets: [], state: JSON.stringify(next), complete: next.done };
  }

  #page(): number {
    return this.#options.pageSize ?? SOLANA_HISTORY_PAGE;
  }

  /** Signatures newer than `newest`, newest first, a few pages at most. */
  async #catchUp(owner: string, newest: string): Promise<string[]> {
    const out: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < CATCH_UP_PAGES; page++) {
      const batch = await this.#signatures(owner, { until: newest, before });
      out.push(...batch);
      if (batch.length < this.#page()) break;
      before = batch.at(-1);
    }
    return out;
  }

  async #signatures(
    owner: string,
    range: { before?: string | undefined; until?: string | undefined },
  ): Promise<string[]> {
    const raw = await jsonRpc(this.#options.http, this.#options.url, 'getSignaturesForAddress', [
      owner,
      {
        limit: this.#page(),
        commitment: 'finalized',
        ...(range.before ? { before: range.before } : {}),
        ...(range.until ? { until: range.until } : {}),
      },
    ]);
    const parsed = SignaturesSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'signatures');
    return parsed.data.map((s) => s.signature);
  }

  async #transaction(owner: string, signature: string): Promise<LedgerTransaction> {
    const raw = await jsonRpc(this.#options.http, this.#options.url, 'getTransaction', [
      signature,
      { encoding: 'jsonParsed', maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION, commitment: 'finalized' },
    ]);
    const parsed = TransactionSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'transaction');
    const tx = parsed.data;
    // Very old blocks may lack the time in the transaction: the block itself has it.
    const blockTime = tx.blockTime ?? (await this.#blockTime(tx.slot));
    return solanaMovements(owner, { ...tx, blockTime }, this.id);
  }

  async #blockTime(slot: number): Promise<number> {
    const parsed = z
      .number()
      .int()
      .safeParse(await jsonRpc(this.#options.http, this.#options.url, 'getBlockTime', [slot]));
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'block time');
    return parsed.data;
  }
}
