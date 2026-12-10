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
import { jsonRpc, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { SolanaStakes } from './stake.ts';
import { SOL, SOLANA_MAINNET, splToken, TOKEN_PROGRAMS } from './chain.ts';

/** Signatures per query. */
export const SOLANA_HISTORY_PAGE = 50;
/** New signatures read per list and step at most, page after page, before going back in time. */
const CATCH_UP_PAGES = 5;
/** Older pages read per step over all the lists (each page is one call plus one per transaction). */
const BACKFILL_PAGES_PER_STEP = 2;
/** Token accounts are listed, and their new signatures looked for, at most this often. */
const TOKEN_ACCOUNTS_INTERVAL_MS = 3_600_000;
/** Token accounts followed at most: spam-heavy wallets have thousands. */
const MAX_TOKEN_ACCOUNTS = 300;
/**
 * Transactions stored before their programs were read (Fase 2 A4), read again per step at most:
 * the history counts as complete only once none is left.
 */
const PROGRAMS_PER_STEP = 50;

/**
 * Programs nearly every transaction calls (system, tokens, fees, memos): they say nothing about the
 * project the wallet used.
 */
const COMMON_PROGRAMS = new Set([
  '11111111111111111111111111111111',
  'ComputeBudget111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo',
  'Stake11111111111111111111111111111111111111',
  'Vote111111111111111111111111111111111111111',
  'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95',
]);

/**
 * Newest transaction format the adapter reads: version 1 transactions exist on mainnet (seen
 * 2026-12-01), and a lower value makes the RPC refuse them.
 */
const MAX_TRANSACTION_VERSION = 1;

/** Lamports can exceed 2^53: with `preciseIntegers` they arrive as bigint. */
const Integer = z.union([z.number().int(), z.bigint()]);

const SignaturesSchema = z.array(z.object({ signature: z.string(), slot: z.number().int() }));
const TokenAccountsSchema = z.object({ value: z.array(z.object({ pubkey: z.string() })) });

const TokenBalanceSchema = z.object({
  accountIndex: z.number().int(),
  mint: z.string(),
  owner: z.string().nullish(),
  uiTokenAmount: z.object({ amount: z.string().regex(/^\d+$/) }),
});

const InstructionSchema = z.object({ programId: z.string() });

const TransactionSchema = z.object({
  slot: z.number().int(),
  blockTime: z.number().int().nullish(),
  meta: z.object({
    err: z.unknown().nullish(),
    innerInstructions: z.array(z.object({ instructions: z.array(InstructionSchema) })).nullish(),
    fee: Integer,
    preBalances: z.array(Integer),
    postBalances: z.array(Integer),
    preTokenBalances: z.array(TokenBalanceSchema).nullish(),
    postTokenBalances: z.array(TokenBalanceSchema).nullish(),
  }),
  transaction: z.object({
    signatures: z.array(z.string()),
    message: z.object({
      accountKeys: z.array(z.object({ pubkey: z.string(), signer: z.boolean() })),
      instructions: z.array(InstructionSchema).nullish(),
    }),
  }),
});
export type SolanaTransaction = z.infer<typeof TransactionSchema>;

const StreamSchema = z.object({
  /** Newest signature already read: catching up stops there. */
  newest: z.string().nullable(),
  /** Oldest signature read so far: going back starts there. */
  oldest: z.string().nullable(),
  done: z.boolean(),
});
type Stream = z.infer<typeof StreamSchema>;

const StateSchema = z.object({
  v: z.literal(2),
  /**
   * One list of signatures per address: the wallet and each of its token accounts. A transfer to
   * an existing token account does not name the wallet, so the wallet's own list misses it.
   */
  streams: z.record(z.string(), StreamSchema),
  /** Last time the token accounts were listed and caught up (ms), null before the first time. */
  checkedAt: z.number().nullable(),
  /**
   * Stake accounts the wallet can withdraw from, ever seen (ADR 0026): their SOL are the wallet's,
   * so moving SOL into or out of them moves nothing.
   */
  stakes: z.array(z.string()).default([]),
});
type SyncState = z.infer<typeof StateSchema>;
const V1StateSchema = StreamSchema.extend({ v: z.literal(1) });

/** Progress of a step; version 1 (the wallet's list only) carries over and the token accounts are added. */
function parseState(raw: string | undefined, owner: string): SyncState {
  const initial: SyncState = {
    v: 2,
    streams: { [owner]: { newest: null, oldest: null, done: false } },
    checkedAt: null,
    stakes: [],
  };
  if (raw === undefined) return initial;
  try {
    const json: unknown = JSON.parse(raw);
    const current = StateSchema.safeParse(json);
    if (current.success) return current.data;
    const v1 = V1StateSchema.safeParse(json);
    if (!v1.success) return initial;
    const { newest, oldest, done } = v1.data;
    return { v: 2, streams: { [owner]: { newest, oldest, done } }, checkedAt: null, stakes: [] };
  } catch {
    return initial;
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
 * The programs a transaction called, inner calls included, without the common ones: the projects
 * the wallet used (Fase 2 A4), in first-seen order.
 */
export function programsOf(tx: SolanaTransaction): string[] {
  const called = [
    ...(tx.transaction.message.instructions ?? []),
    ...(tx.meta.innerInstructions ?? []).flatMap((inner) => inner.instructions),
  ].map((instruction) => instruction.programId);
  return [...new Set(called)].filter((program) => !COMMON_PROGRAMS.has(program));
}

/** Token accounts of the wallet a transaction touched (closed ones too, which no listing shows). */
export function ownedTokenAccounts(owner: string, tx: SolanaTransaction): string[] {
  const keys = tx.transaction.message.accountKeys;
  const accounts = [...(tx.meta.preTokenBalances ?? []), ...(tx.meta.postTokenBalances ?? [])]
    .filter((b) => b.owner === owner)
    .flatMap((b) => {
      const key = keys[b.accountIndex]?.pubkey;
      return key === undefined || key === owner ? [] : [key];
    });
  return [...new Set(accounts)];
}

/**
 * What a Solana transaction did to a wallet, exactly: the runtime records every account's balance
 * before and after (SOL and tokens), so the movement is the difference (ADR 0017). The fee is paid
 * by the first signer; for that signer it is kept apart from the SOL movement. Transactions older
 * than the `owner` field of token balances (before late 2021) do not say whose token accounts they
 * touched: their SOL is exact, their tokens are left out and they are marked incomplete. (Counting
 * the accounts known to be the wallet's was tried: temporary accounts of that era are not known,
 * so it counted one side of many moves and made things worse.)
 */
export function solanaMovements(
  owner: string,
  tx: SolanaTransaction,
  source: string,
  stakes: ReadonlySet<string> = new Set(),
): LedgerTransaction {
  const keys = tx.transaction.message.accountKeys;
  const payer = keys[0]?.pubkey === owner;
  const fee = payer ? BigInt(tx.meta.fee) : null;
  const deltas = tokenDeltas(owner, tx);
  // The wallet's SOL and those of its stake accounts (ADR 0026): staking moves nothing.
  const own = keys.flatMap((k, i) => (k.pubkey === owner || stakes.has(k.pubkey) ? [i] : []));
  const touchesStake = keys.some((k) => stakes.has(k.pubkey));
  if (own.length > 0) {
    const sol = own.reduce(
      (total, i) => total + BigInt(tx.meta.postBalances[i] ?? 0) - BigInt(tx.meta.preBalances[i] ?? 0),
      0n,
    );
    deltas.push({ assetId: SOL, delta: sol + (fee ?? 0n) });
  }
  const movements = netMovements(deltas);
  const status = tx.meta.err === null || tx.meta.err === undefined ? 'success' : 'failed';
  let kind = classifyTransaction(status, movements);
  if (status === 'success' && touchesStake && movements.length === 0) kind = 'stake';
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
    programs: programsOf(tx),
    kind,
    complete: !ownerless(tx),
    source,
  };
}

function ownerless(tx: SolanaTransaction): boolean {
  return [...(tx.meta.preTokenBalances ?? []), ...(tx.meta.postTokenBalances ?? [])].some((b) => !b.owner);
}

export interface SolanaHistoryOptions {
  /** Adapter id, e.g. `helius-history`. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly url: string;
  readonly clock?: Clock | undefined;
  /** Signatures per query; smaller in fixtures. */
  readonly pageSize?: number | undefined;
  /** Smaller in fixtures. */
  readonly maxTokenAccounts?: number | undefined;
}

/**
 * Solana history via RPC (ADR 0017): signatures of the wallet and of its token accounts, newest
 * first, then each transaction with its balances before and after. Each step catches up with new
 * signatures (those of the token accounts at most hourly), then reads older pages.
 */
export class SolanaHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: SolanaHistoryOptions;
  readonly #clock: Clock;

  constructor(options: SolanaHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (request.chain !== SOLANA_MAINNET || request.wallet.namespace !== 'solana') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address;
    const state = parseState(request.state, owner);
    const now = this.#clock.now();
    const due = state.checkedAt === null || now - state.checkedAt >= TOKEN_ACCOUNTS_INTERVAL_MS;
    if (due) {
      await this.#addTokenAccounts(owner, state);
      await this.#addStakeAccounts(owner, state);
      state.checkedAt = now;
    }
    const found: string[] = [];
    for (const [address, stream] of Object.entries(state.streams)) {
      // A list read to the end with nothing in it (an empty token account) is looked at again too.
      const started = stream.newest !== null || stream.done;
      if (started && (due || address === owner)) found.push(...(await this.#catchUp(address, stream)));
    }
    found.push(...(await this.#backfill(owner, state)));
    const signatures = [...new Set(found)];
    const known = await request.known(signatures);
    const transactions: LedgerTransaction[] = [];
    for (const signature of signatures.filter((s) => !known.has(s))) {
      const { transaction, tokenAccounts } = await this.#transaction(owner, signature, new Set(state.stakes));
      transactions.push(transaction);
      for (const account of tokenAccounts) this.#follow(state, account);
    }
    const reread = await this.#reread(owner, request, new Set(state.stakes));
    transactions.push(...reread.transactions);
    const complete = Object.values(state.streams).every((s) => s.done) && reread.done;
    return { transactions, assets: [], state: JSON.stringify(state), complete, unreadable: reread.unreadable };
  }

  /**
   * Transactions stored before their programs were read, read again (one call each). Those the
   * node no longer gives back are reported, to be stored with no programs and not asked for again.
   */
  async #reread(
    owner: string,
    request: HistoryRequest,
    stakes: ReadonlySet<string>,
  ): Promise<{ transactions: LedgerTransaction[]; unreadable: string[]; done: boolean }> {
    const unread = request.unreadPrograms ? await request.unreadPrograms(PROGRAMS_PER_STEP) : [];
    const transactions: LedgerTransaction[] = [];
    const unreadable: string[] = [];
    for (const signature of unread) {
      try {
        transactions.push((await this.#transaction(owner, signature, stakes)).transaction);
      } catch (error) {
        if (!(error instanceof ProviderError && error.kind === 'invalid-response')) throw error;
        unreadable.push(signature);
      }
    }
    return { transactions, unreadable, done: unread.length < PROGRAMS_PER_STEP };
  }

  #page(): number {
    return this.#options.pageSize ?? SOLANA_HISTORY_PAGE;
  }

  /** Starts following a token account, within the cap. */
  #follow(state: SyncState, address: string): void {
    if (state.streams[address] !== undefined) return;
    if (Object.keys(state.streams).length > (this.#options.maxTokenAccounts ?? MAX_TOKEN_ACCOUNTS)) return;
    state.streams[address] = { newest: null, oldest: null, done: false };
  }

  async #addStakeAccounts(owner: string, state: SyncState): Promise<void> {
    const accounts = await new SolanaStakes(this.#options.http, this.#options.url).accounts(owner);
    state.stakes = [...new Set([...state.stakes, ...accounts.map((a) => a.pubkey)])];
  }

  async #addTokenAccounts(owner: string, state: SyncState): Promise<void> {
    for (const programId of TOKEN_PROGRAMS) {
      const raw = await jsonRpc(this.#options.http, this.#options.url, 'getTokenAccountsByOwner', [
        owner,
        { programId },
        { encoding: 'base64', dataSlice: { offset: 0, length: 0 }, commitment: 'finalized' },
      ]);
      const parsed = TokenAccountsSchema.safeParse(raw);
      if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'token accounts');
      for (const account of parsed.data.value) this.#follow(state, account.pubkey);
    }
  }

  /** Older pages of the lists not read to the end, the wallet's own first, within the step's budget. */
  async #backfill(owner: string, state: SyncState): Promise<string[]> {
    const out: string[] = [];
    const order = [owner, ...Object.keys(state.streams).filter((a) => a !== owner)];
    let budget = BACKFILL_PAGES_PER_STEP;
    for (const address of order) {
      const stream = state.streams[address];
      if (!stream || stream.done) continue;
      const older = await this.#signatures(address, { before: stream.oldest ?? undefined });
      out.push(...older);
      state.streams[address] = {
        newest: stream.newest ?? older[0] ?? null,
        oldest: older.at(-1) ?? stream.oldest,
        done: older.length < this.#page(),
      };
      budget--;
      if (budget === 0) break;
    }
    return out;
  }

  /** Signatures of an address newer than the newest read, a few pages at most. */
  async #catchUp(address: string, stream: Stream): Promise<string[]> {
    const until = stream.newest ?? undefined;
    const out: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < CATCH_UP_PAGES; page++) {
      const batch = await this.#signatures(address, { until, before });
      out.push(...batch);
      if (batch.length < this.#page()) break;
      before = batch.at(-1);
    }
    stream.newest = out[0] ?? stream.newest;
    return out;
  }

  async #signatures(
    address: string,
    range: { before?: string | undefined; until?: string | undefined },
  ): Promise<string[]> {
    const raw = await jsonRpc(this.#options.http, this.#options.url, 'getSignaturesForAddress', [
      address,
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

  async #transaction(
    owner: string,
    signature: string,
    stakes: ReadonlySet<string>,
  ): Promise<{ transaction: LedgerTransaction; tokenAccounts: string[] }> {
    const raw = await jsonRpc(this.#options.http, this.#options.url, 'getTransaction', [
      signature,
      { encoding: 'jsonParsed', maxSupportedTransactionVersion: MAX_TRANSACTION_VERSION, commitment: 'finalized' },
    ]);
    const parsed = TransactionSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'transaction');
    const tx = parsed.data;
    // Very old blocks may lack the time in the transaction: the block itself has it.
    const blockTime = tx.blockTime ?? (await this.#blockTime(tx.slot));
    return {
      transaction: solanaMovements(owner, { ...tx, blockTime }, this.id, stakes),
      tokenAccounts: ownedTokenAccounts(owner, tx),
    };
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
