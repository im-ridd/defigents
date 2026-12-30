import {
  parseAssetId,
  TransferRefusedError,
  type CallDraft,
  type ChainCallProvider,
  type ChainId,
  type TransferDraft,
  type TransferProvider,
  type TransactionCostReader,
  type TransferStatus,
  type UnsignedCall,
  type UnsignedTransfer,
} from '@defigents/core';
import { jsonRpc, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { base58, base64 } from '@scure/base';
import { z } from 'zod';
import { SOL, SOLANA_MAINNET, TOKEN_PROGRAMS } from './chain.ts';
import {
  associatedTokenAccount,
  compileLegacyMessage,
  compileV0Message,
  instructions,
  isTokenProgram,
  readLookupTable,
  unsignedTransaction,
  type Instruction,
  type LookupTable,
} from './message.ts';

/** Every Solana transaction pays this per signature; ours have one. */
const SIGNATURE_FEE = 5000n;
/** Compute units a simulation may use, and the most a transfer is given (the signer's ceiling too). */
const MAX_COMPUTE_UNITS = 400_000;
const COMPUTE_MARGIN_PERCENT = 120;
/** Priority price bounds in micro-lamports per unit: enough to land, never more than 0.0004 SOL. */
const MIN_PRIORITY_PRICE = 10_000n;
const MAX_PRIORITY_PRICE = 1_000_000n;
/** A swap through several pools needs more than a transfer: the signer's ceiling for a swap (Agents 3-8). */
const MAX_CALL_COMPUTE_UNITS = 1_400_000;
/** One signature and the message must fit in one packet. */
const MAX_TRANSACTION_BYTES = 1232;
/** `getRecentPrioritizationFees` takes at most this many accounts. */
const MAX_FEE_ACCOUNTS = 128;
const LOOKUP_TABLE_PROGRAM = 'AddressLookupTab1e1111111111111111111111111';
/** A recent blockhash lives about a minute: past this, a transaction not seen will never land. */
const DROPPED_AFTER_MS = 3 * 60_000;
/** Size of a token account: classic, and Token-2022 with the immutable owner its accounts carry. */
const TOKEN_ACCOUNT_SIZE = { classic: 165, extended: 170 } as const;

const Integer = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]).transform((v) => BigInt(v));
const Blockhash = z.object({ value: z.object({ blockhash: z.string().min(32) }) });
const Lamports = z.object({ value: Integer });
const PriorityFees = z.array(z.object({ prioritizationFee: Integer }));
const AccountInfo = z.object({ value: z.object({}).loose().nullable() });
const TokenAccounts = z.object({
  value: z.array(
    z.object({
      pubkey: z.string(),
      account: z.object({
        owner: z.string(),
        data: z.object({
          parsed: z.object({
            info: z.object({
              tokenAmount: z.object({ amount: z.string().regex(/^\d+$/u), decimals: z.number().int().min(0).max(255) }),
            }),
          }),
        }),
      }),
    }),
  ),
});
const Simulation = z.object({
  value: z.object({ err: z.unknown(), unitsConsumed: Integer.optional(), logs: z.array(z.string()).nullish() }),
});
const Signature = z.string().min(64).max(100);
const Accounts = z.object({
  value: z.array(z.object({ owner: z.string(), data: z.tuple([z.string(), z.literal('base64')]) }).nullable()),
});
const Cost = z.object({ meta: z.object({ fee: Integer }) }).nullable();
const Statuses = z.object({
  value: z.array(z.object({ err: z.unknown(), confirmationStatus: z.string().nullish() }).nullable()),
});

export interface SolanaTransfersOptions {
  /** Adapter id, e.g. `helius-rpc`: one adapter per RPC service. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true`: lamports arrive as JSON numbers. */
  readonly http: HttpClient;
  readonly url: string;
  readonly clock?: Clock | undefined;
}

interface TokenSource {
  account: string;
  program: string;
  mint: string;
  decimals: number;
  balance: bigint;
}

/** What one transfer needs besides the amount: the token side, the account it may open, the fee. */
interface Plan {
  token: TokenSource | undefined;
  destination: string | undefined;
  opensAccount: boolean;
  rent: bigint;
  price: bigint;
  blockhash: string;
}

const refuse = (reason: 'unsupported' | 'insufficient-funds' | 'rejected', message: string): never => {
  throw new TransferRefusedError(reason, message);
};

/** Ascending order of bigints, for `sort`. */
function ascending(a: bigint, b: bigint): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

const priorityFee = (units: number, price: bigint): bigint => (BigInt(units) * price + 999_999n) / 1_000_000n;

/** The upper quartile of the recent prices, within bounds. */
function priorityPrice(fees: readonly bigint[]): bigint {
  const sorted = [...fees].sort(ascending);
  const quartile = sorted[Math.floor(sorted.length * 0.75)] ?? 0n;
  if (quartile < MIN_PRIORITY_PRICE) return MIN_PRIORITY_PRICE;
  return quartile > MAX_PRIORITY_PRICE ? MAX_PRIORITY_PRICE : quartile;
}

/** The simulation's error, in a few words. */
function simulationError(err: unknown, logs: readonly string[] | null | undefined): string {
  const text = JSON.stringify(err);
  if (text.includes('InsufficientFundsForRent')) return "it would leave an account below Solana's minimum balance";
  const failure = logs?.findLast((line) => /failed|error|insufficient/iu.test(line));
  return (failure ?? text).slice(0, 160);
}

/**
 * Plain transfers of SOL or an SPL token on Solana (Agents 2), over one RPC service: a legacy message
 * with a compute budget sized by a simulation, the recipient's token account opened when missing.
 * Calls to programs (a route's swap, Agents 3-8) become v0 messages with the route's lookup tables.
 * Never signs.
 */
export class SolanaTransfers implements TransferProvider, ChainCallProvider, TransactionCostReader {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #url: string;
  readonly #clock: Clock;

  constructor(options: SolanaTransfersOptions) {
    this.id = options.id;
    this.#http = options.http;
    this.#url = options.url;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async #call<S extends z.ZodType>(method: string, params: unknown, schema: S): Promise<z.infer<S>> {
    const parsed = schema.safeParse(await jsonRpc(this.#http, this.#url, method, params));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', `RPC ${method}: bad answer`);
    return parsed.data;
  }

  async prepare(draft: TransferDraft): Promise<UnsignedTransfer> {
    if (draft.chain !== SOLANA_MAINNET) refuse('unsupported', 'Transfers are not available on this chain');
    const mint = this.#mintOf(draft);
    const [coins, plan] = await Promise.all([this.#lamports(draft.from), this.#plan(draft, mint)]);
    const held = plan.token?.balance ?? coins;
    if (held === 0n || (draft.amount !== 'max' && draft.amount > held)) {
      refuse('insufficient-funds', 'The wallet does not hold that much of this asset');
    }
    // For "max" of SOL the amount depends on the fee: simulate with the worst-case fee first.
    const worstFee = SIGNATURE_FEE + priorityFee(MAX_COMPUTE_UNITS, plan.price) + plan.rent;
    const probe = this.#amountFor(draft, plan, held, worstFee);
    const units = await this.#simulate(draft, plan, probe, MAX_COMPUTE_UNITS);
    const limit = Math.min(MAX_COMPUTE_UNITS, Math.ceil((units * COMPUTE_MARGIN_PERCENT) / 100));
    const fee = SIGNATURE_FEE + priorityFee(limit, plan.price) + plan.rent;
    const amount = this.#amountFor(draft, plan, held, fee);
    if (fee > coins - (plan.token ? 0n : amount)) {
      refuse('insufficient-funds', 'Not enough SOL for this amount and the network fee');
    }
    if (amount !== probe) await this.#simulate(draft, plan, amount, limit);
    const message = compileLegacyMessage(draft.from, this.#instructions(draft, plan, amount, limit), plan.blockhash);
    return { chain: draft.chain, asset: draft.asset, amount, fee, maxFee: fee, transaction: base64.encode(message) };
  }

  #mintOf(draft: TransferDraft): string | undefined {
    if (draft.asset === SOL) return undefined;
    const parts = parseAssetId(draft.asset);
    if (parts.chainId !== SOLANA_MAINNET || parts.assetNamespace !== 'token') {
      refuse('unsupported', 'Only SOL or an SPL token can be sent');
    }
    return parts.assetReference;
  }

  #amountFor(draft: TransferDraft, plan: Plan, held: bigint, fee: bigint): bigint {
    if (draft.amount !== 'max') return draft.amount;
    if (plan.token) return held;
    const amount = held - fee;
    return amount > 0n ? amount : refuse('insufficient-funds', 'Not enough SOL to pay the network fee');
  }

  async #lamports(owner: string): Promise<bigint> {
    return (await this.#call('getBalance', [owner, { commitment: 'confirmed' }], Lamports)).value;
  }

  async #plan(draft: TransferDraft, mint: string | undefined): Promise<Plan> {
    const [blockhash, token] = await Promise.all([
      this.#call('getLatestBlockhash', [{ commitment: 'confirmed' }], Blockhash),
      mint === undefined ? Promise.resolve(undefined) : this.#tokenSource(draft.from, mint),
    ]);
    const destination = token ? associatedTokenAccount(draft.to, token.mint, token.program) : undefined;
    const writable = [draft.from, destination ?? draft.to, ...(token ? [token.account] : [])];
    const [fees, opensAccount] = await Promise.all([
      this.#call('getRecentPrioritizationFees', [writable], PriorityFees),
      destination === undefined ? Promise.resolve(false) : this.#missing(destination),
    ]);
    const rent = opensAccount && token ? await this.#tokenAccountRent(token) : 0n;
    const price = priorityPrice(fees.map((f) => f.prioritizationFee));
    return { token, destination, opensAccount, rent, price, blockhash: blockhash.value.blockhash };
  }

  /** The wallet's account of the token that holds the most of it. */
  async #tokenSource(owner: string, mint: string): Promise<TokenSource> {
    const params = [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }];
    const { value } = await this.#call('getTokenAccountsByOwner', params, TokenAccounts);
    const accounts = value
      .filter((a) => isTokenProgram(a.account.owner))
      .map((a) => ({
        account: a.pubkey,
        program: a.account.owner,
        mint,
        decimals: a.account.data.parsed.info.tokenAmount.decimals,
        balance: BigInt(a.account.data.parsed.info.tokenAmount.amount),
      }))
      .sort((a, b) => ascending(b.balance, a.balance));
    return accounts[0] ?? refuse('insufficient-funds', 'The wallet does not hold this token');
  }

  async #missing(account: string): Promise<boolean> {
    const info = await this.#call(
      'getAccountInfo',
      [account, { encoding: 'base64', commitment: 'confirmed' }],
      AccountInfo,
    );
    return info.value === null;
  }

  async #tokenAccountRent(token: TokenSource): Promise<bigint> {
    const size = token.program === TOKEN_PROGRAMS[0] ? TOKEN_ACCOUNT_SIZE.classic : TOKEN_ACCOUNT_SIZE.extended;
    return this.#call('getMinimumBalanceForRentExemption', [size], Integer);
  }

  #instructions(draft: TransferDraft, plan: Plan, amount: bigint, limit: number): Instruction[] {
    const budget = [instructions.computeLimit(limit), instructions.computePrice(plan.price)];
    const { token, destination } = plan;
    if (!token || destination === undefined)
      return [...budget, instructions.systemTransfer(draft.from, draft.to, amount)];
    return [
      ...budget,
      ...(plan.opensAccount ? [instructions.createAccountIdempotent(token, draft.from, destination, draft.to)] : []),
      instructions.transferChecked(token, token.account, destination, draft.from, amount),
    ];
  }

  /** Runs the transfer against the chain; returns the compute units it used. */
  async #simulate(draft: TransferDraft, plan: Plan, amount: bigint, limit: number): Promise<number> {
    const message = compileLegacyMessage(draft.from, this.#instructions(draft, plan, amount, limit), plan.blockhash);
    const options = { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, commitment: 'confirmed' };
    const { value } = await this.#call(
      'simulateTransaction',
      [base64.encode(unsignedTransaction(message)), options],
      Simulation,
    );
    if (value.err !== null && value.err !== undefined) {
      refuse('rejected', `The network says this transfer would fail: ${simulationError(value.err, value.logs)}`);
    }
    return Number(value.unitsConsumed ?? BigInt(MAX_COMPUTE_UNITS));
  }

  async prepareCall(draft: CallDraft): Promise<UnsignedCall> {
    const { call } = draft;
    if (draft.chain !== SOLANA_MAINNET || call.family !== 'solana') {
      return refuse('unsupported', 'Only Solana calls are made here');
    }
    const list: Instruction[] = call.instructions.map((i) => ({
      program: i.program,
      accounts: i.accounts,
      data: base64.decode(i.data),
    }));
    const writable = [...new Set(list.flatMap((i) => i.accounts.filter((a) => a.writable).map((a) => a.address)))];
    const [blockhash, tables, coins, fees] = await Promise.all([
      this.#call('getLatestBlockhash', [{ commitment: 'confirmed' }], Blockhash),
      this.#lookupTables(call.lookupTables.map((t) => t.address)),
      this.#lamports(draft.from),
      this.#call('getRecentPrioritizationFees', [writable.slice(0, MAX_FEE_ACCOUNTS)], PriorityFees),
    ]);
    const price = priorityPrice(fees.map((f) => f.prioritizationFee));
    const keepStatic = new Set(call.staticAccounts);
    const compile = (limit: number): Uint8Array =>
      compileV0Message(
        draft.from,
        [instructions.computeLimit(limit), instructions.computePrice(price), ...list],
        tables,
        keepStatic,
        blockhash.value.blockhash,
      );
    const units = await this.#simulateMessage(compile(MAX_CALL_COMPUTE_UNITS), MAX_CALL_COMPUTE_UNITS);
    const limit = Math.min(MAX_CALL_COMPUTE_UNITS, Math.ceil((units * COMPUTE_MARGIN_PERCENT) / 100));
    const message = compile(limit);
    if (message.length + 65 > MAX_TRANSACTION_BYTES) refuse('rejected', 'The route is too large for one transaction');
    const fee = SIGNATURE_FEE + priorityFee(limit, price);
    if (coins < fee) refuse('insufficient-funds', 'Not enough SOL to pay the network fee');
    return { chain: draft.chain, fee, maxFee: fee, transaction: base64.encode(message) };
  }

  allowance(): Promise<bigint> {
    return Promise.reject(new TransferRefusedError('unsupported', 'Solana tokens have no allowances'));
  }

  /** The route's lookup tables as the chain holds them; a table that is gone or closing is left out. */
  async #lookupTables(addresses: readonly string[]): Promise<LookupTable[]> {
    if (addresses.length === 0) return [];
    const params = [addresses, { encoding: 'base64', commitment: 'confirmed' }];
    const { value } = await this.#call('getMultipleAccounts', params, Accounts);
    const tables: LookupTable[] = [];
    for (const [i, address] of addresses.entries()) {
      const account = value[i];
      const table =
        account?.owner === LOOKUP_TABLE_PROGRAM ? readLookupTable(address, base64.decode(account.data[0])) : undefined;
      if (table) tables.push(table);
    }
    return tables;
  }

  /** Runs a message against the chain; returns the compute units it used. */
  async #simulateMessage(message: Uint8Array, limit: number): Promise<number> {
    const options = { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, commitment: 'confirmed' };
    const { value } = await this.#call(
      'simulateTransaction',
      [base64.encode(unsignedTransaction(message)), options],
      Simulation,
    );
    if (value.err !== null && value.err !== undefined) {
      refuse('rejected', `The network says this call would fail: ${simulationError(value.err, value.logs)}`);
    }
    return Number(value.unitsConsumed ?? BigInt(limit));
  }

  async broadcast(chain: ChainId, signed: string): Promise<string> {
    if (chain !== SOLANA_MAINNET) refuse('unsupported', 'Transfers are not available on this chain');
    const bytes = base64.decode(signed);
    if (bytes[0] !== 1 || bytes.length < 65) throw new TypeError('signed Solana transaction must carry one signature');
    const signature = base58.encode(bytes.subarray(1, 65));
    const options = { encoding: 'base64', preflightCommitment: 'confirmed' };
    try {
      await this.#call('sendTransaction', [signed, options], Signature);
      return signature;
    } catch (error) {
      if (!(error instanceof ProviderError) || error.kind !== 'rejected') throw error;
      // A retried send answers "already processed": the first one went through.
      if ((await this.#statusOf(signature)) !== undefined) return signature;
      const detail = error.message.replace(/^.*?RPC \w+: /u, '');
      throw new TransferRefusedError('rejected', `The network refused the transaction: ${detail}`, { cause: error });
    }
  }

  async #statusOf(signature: string): Promise<TransferStatus | undefined> {
    const params = [[signature], { searchTransactionHistory: true }];
    const [status] = (await this.#call('getSignatureStatuses', params, Statuses)).value;
    if (!status) return undefined;
    if (status.err !== null && status.err !== undefined) return 'failed';
    return status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized'
      ? 'confirmed'
      : 'pending';
  }

  async status(chain: ChainId, hash: string, sentAt: Date): Promise<TransferStatus> {
    if (chain !== SOLANA_MAINNET) refuse('unsupported', 'Transfers are not available on this chain');
    const status = await this.#statusOf(hash);
    if (status) return status;
    return this.#clock.now() - sentAt.getTime() > DROPPED_AFTER_MS ? 'dropped' : 'pending';
  }

  /** The network's fee, priority included; opening an account is not one, and does not count. */
  async paidFor(chain: ChainId, hash: string): Promise<bigint | undefined> {
    if (chain !== SOLANA_MAINNET) refuse('unsupported', 'Transfers are not available on this chain');
    const options = { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 };
    return (await this.#call('getTransaction', [hash, options], Cost))?.meta.fee;
  }
}
