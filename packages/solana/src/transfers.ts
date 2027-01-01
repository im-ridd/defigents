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
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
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
  type Instruction,
  type LookupTable,
} from './message.ts';
import {
  ascending,
  feeOf,
  Integer,
  limitFor,
  MAX_COMPUTE_UNITS,
  refuse,
  SolanaTransactionRpc,
} from './transaction-rpc.ts';

/** A swap through several pools needs more than a transfer: the signer's ceiling for a swap (Agents 3-8). */
const MAX_CALL_COMPUTE_UNITS = 1_400_000;
/** One signature and the message must fit in one packet. */
const MAX_TRANSACTION_BYTES = 1232;
const LOOKUP_TABLE_PROGRAM = 'AddressLookupTab1e1111111111111111111111111';
/** A recent blockhash lives about a minute: past this, a transaction not seen will never land. */
const DROPPED_AFTER_MS = 3 * 60_000;
/** Size of a token account: classic, and Token-2022 with the immutable owner its accounts carry. */
export const TOKEN_ACCOUNT_SIZE = { classic: 165, extended: 170 } as const;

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

/**
 * Plain transfers of SOL or an SPL token on Solana (Agents 2), over one RPC service: a legacy message
 * with a compute budget sized by a simulation, the recipient's token account opened when missing.
 * Calls to programs (a route's swap, Agents 3-8) become v0 messages with the route's lookup tables.
 * Never signs.
 */
export class SolanaTransfers implements TransferProvider, ChainCallProvider, TransactionCostReader {
  readonly id: string;
  readonly #rpc: SolanaTransactionRpc;
  readonly #clock: Clock;

  constructor(options: SolanaTransfersOptions) {
    this.id = options.id;
    this.#rpc = new SolanaTransactionRpc(options.http, options.url);
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async prepare(draft: TransferDraft): Promise<UnsignedTransfer> {
    if (draft.chain !== SOLANA_MAINNET) refuse('unsupported', 'Transfers are not available on this chain');
    const mint = this.#mintOf(draft);
    const [coins, plan] = await Promise.all([this.#rpc.lamports(draft.from), this.#plan(draft, mint)]);
    const held = plan.token?.balance ?? coins;
    if (held === 0n || (draft.amount !== 'max' && draft.amount > held)) {
      refuse('insufficient-funds', 'The wallet does not hold that much of this asset');
    }
    // For "max" of SOL the amount depends on the fee: simulate with the worst-case fee first.
    const worstFee = feeOf(MAX_COMPUTE_UNITS, plan.price) + plan.rent;
    const probe = this.#amountFor(draft, plan, held, worstFee);
    const units = await this.#simulate(draft, plan, probe, MAX_COMPUTE_UNITS);
    const limit = limitFor(units, MAX_COMPUTE_UNITS);
    const fee = feeOf(limit, plan.price) + plan.rent;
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

  async #plan(draft: TransferDraft, mint: string | undefined): Promise<Plan> {
    const [blockhash, token] = await Promise.all([
      this.#rpc.blockhash(),
      mint === undefined ? Promise.resolve(undefined) : this.#tokenSource(draft.from, mint),
    ]);
    const destination = token ? associatedTokenAccount(draft.to, token.mint, token.program) : undefined;
    const writable = [draft.from, destination ?? draft.to, ...(token ? [token.account] : [])];
    const [price, opensAccount] = await Promise.all([
      this.#rpc.priorityPrice(writable),
      destination === undefined ? Promise.resolve(false) : this.#missing(destination),
    ]);
    const rent = opensAccount && token ? await this.#tokenAccountRent(token) : 0n;
    return { token, destination, opensAccount, rent, price, blockhash };
  }

  /** The wallet's account of the token that holds the most of it. */
  async #tokenSource(owner: string, mint: string): Promise<TokenSource> {
    const params = [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }];
    const { value } = await this.#rpc.call('getTokenAccountsByOwner', params, TokenAccounts);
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
    const info = await this.#rpc.call(
      'getAccountInfo',
      [account, { encoding: 'base64', commitment: 'confirmed' }],
      AccountInfo,
    );
    return info.value === null;
  }

  async #tokenAccountRent(token: TokenSource): Promise<bigint> {
    const size = token.program === TOKEN_PROGRAMS[0] ? TOKEN_ACCOUNT_SIZE.classic : TOKEN_ACCOUNT_SIZE.extended;
    return this.#rpc.rent(size);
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
  #simulate(draft: TransferDraft, plan: Plan, amount: bigint, limit: number): Promise<number> {
    const message = compileLegacyMessage(draft.from, this.#instructions(draft, plan, amount, limit), plan.blockhash);
    return this.#rpc.simulate(message, MAX_COMPUTE_UNITS, 'transfer');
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
    const [blockhash, tables, coins, price] = await Promise.all([
      this.#rpc.blockhash(),
      this.#lookupTables(call.lookupTables.map((t) => t.address)),
      this.#rpc.lamports(draft.from),
      this.#rpc.priorityPrice(writable),
    ]);
    const keepStatic = new Set(call.staticAccounts);
    const compile = (limit: number): Uint8Array =>
      compileV0Message(
        draft.from,
        [instructions.computeLimit(limit), instructions.computePrice(price), ...list],
        tables,
        keepStatic,
        blockhash,
      );
    const units = await this.#rpc.simulate(compile(MAX_CALL_COMPUTE_UNITS), MAX_CALL_COMPUTE_UNITS, 'call');
    const limit = limitFor(units, MAX_CALL_COMPUTE_UNITS);
    const message = compile(limit);
    if (message.length + 65 > MAX_TRANSACTION_BYTES) refuse('rejected', 'The route is too large for one transaction');
    const fee = feeOf(limit, price);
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
    const { value } = await this.#rpc.call('getMultipleAccounts', params, Accounts);
    const tables: LookupTable[] = [];
    for (const [i, address] of addresses.entries()) {
      const account = value[i];
      const table =
        account?.owner === LOOKUP_TABLE_PROGRAM ? readLookupTable(address, base64.decode(account.data[0])) : undefined;
      if (table) tables.push(table);
    }
    return tables;
  }

  async broadcast(chain: ChainId, signed: string): Promise<string> {
    if (chain !== SOLANA_MAINNET) refuse('unsupported', 'Transfers are not available on this chain');
    const bytes = base64.decode(signed);
    if (bytes[0] !== 1 || bytes.length < 65) throw new TypeError('signed Solana transaction must carry one signature');
    const signature = base58.encode(bytes.subarray(1, 65));
    const options = { encoding: 'base64', preflightCommitment: 'confirmed' };
    try {
      await this.#rpc.call('sendTransaction', [signed, options], Signature);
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
    const [status] = (await this.#rpc.call('getSignatureStatuses', params, Statuses)).value;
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
    const options = { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 };
    return (await this.#rpc.call('getTransaction', [hash, options], Cost))?.meta.fee;
  }
}
