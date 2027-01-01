import {
  parseAssetId,
  TransferRefusedError,
  type AccountRents,
  type AssetId,
  type ChainId,
  type EmptyingDraft,
  type TokenAccountOpening,
  type TokenAccountProvider,
  type UnsignedTransfer,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { base64 } from '@scure/base';
import { z } from 'zod';
import { SOL, SOLANA_MAINNET, TOKEN_PROGRAMS } from './chain.ts';
import {
  associatedTokenAccount,
  compileLegacyMessage,
  instructions,
  isTokenProgram,
  type Instruction,
} from './message.ts';
import { feeOf, Integer, limitFor, MAX_COMPUTE_UNITS, refuse, SolanaTransactionRpc } from './transaction-rpc.ts';
import { TOKEN_ACCOUNT_SIZE } from './transfers.ts';

/** The network changes its rents by a vote, months apart. */
const RENTS_MS = 3_600_000;
/** Accounts closed by one transaction: an address of ours has two or three. */
const MOST_CLOSED = 8;

const Owned = z.object({ value: z.object({ owner: z.string() }).loose().nullable() });
const TokenAccounts = z.object({
  value: z.array(
    z.object({
      pubkey: z.string(),
      account: z.object({
        lamports: Integer,
        owner: z.string(),
        data: z.object({
          parsed: z.object({ info: z.object({ tokenAmount: z.object({ amount: z.string().regex(/^\d+$/u) }) }) }),
        }),
      }),
    }),
  ),
});

export interface SolanaTokenAccountsOptions {
  /** Adapter id, e.g. `helius-rpc`: one adapter per RPC service. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true`: lamports arrive as JSON numbers. */
  readonly http: HttpClient;
  readonly url: string;
  readonly clock?: Clock | undefined;
}

interface EmptyAccount {
  readonly address: string;
  readonly program: string;
  readonly lamports: bigint;
}

const sizeIn = (program: string): number =>
  program === TOKEN_PROGRAMS[0] ? TOKEN_ACCOUNT_SIZE.classic : TOKEN_ACCOUNT_SIZE.extended;

function mintOf(asset: AssetId): string {
  const { chainId, assetNamespace, assetReference } = parseAssetId(asset);
  if (chainId !== SOLANA_MAINNET || assetNamespace !== 'token') {
    refuse('unsupported', 'Only an SPL token has an account of its own');
  }
  return assetReference;
}

/** Opens, prices and closes the token accounts of the addresses we use once (plan S-3h). Never signs. */
export class SolanaTokenAccounts implements TokenAccountProvider {
  readonly id: string;
  readonly #rpc: SolanaTransactionRpc;
  readonly #clock: Clock;
  #rents: { readonly until: number; readonly value: AccountRents } | undefined;

  constructor(options: SolanaTokenAccountsOptions) {
    this.id = options.id;
    this.#rpc = new SolanaTransactionRpc(options.http, options.url);
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async rents(chain: ChainId): Promise<AccountRents> {
    this.#check(chain);
    const now = this.#clock.now();
    if (this.#rents !== undefined && this.#rents.until > now) return this.#rents.value;
    const [least, token] = await Promise.all([this.#rpc.rent(0), this.#rpc.rent(TOKEN_ACCOUNT_SIZE.extended)]);
    const value = { least, token };
    this.#rents = { until: now + RENTS_MS, value };
    return value;
  }

  async openingCost({ chain, asset, owner }: TokenAccountOpening): Promise<bigint> {
    this.#check(chain);
    if (asset === SOL) return 0n;
    const mint = mintOf(asset);
    const program = await this.#programOf(mint);
    const account = associatedTokenAccount(owner, mint, program);
    return (await this.#ownerOf(account)) === undefined ? this.#rpc.rent(sizeIn(program)) : 0n;
  }

  async prepareOpening(opening: TokenAccountOpening & { readonly payer: string }): Promise<UnsignedTransfer> {
    const { chain, asset, owner, payer } = opening;
    this.#check(chain);
    const mint = mintOf(asset);
    const program = await this.#programOf(mint);
    const account = associatedTokenAccount(owner, mint, program);
    const [rent, coins] = await Promise.all([this.#rpc.rent(sizeIn(program)), this.#rpc.lamports(payer)]);
    const create = instructions.createAccountIdempotent({ program, mint }, payer, account, owner);
    const { fee, transaction } = await this.#built(payer, [account], () => [create]);
    if (coins < rent + fee) refuse('insufficient-funds', 'Not enough SOL to open the account');
    return { chain, asset, amount: rent, fee, maxFee: fee, transaction };
  }

  /** One that the network does not let go (a token with rules of its own) stays, and the SOL leaves without it. */
  async prepareEmptying(draft: EmptyingDraft): Promise<UnsignedTransfer> {
    this.#check(draft.chain);
    const [held, accounts] = await Promise.all([this.#rpc.lamports(draft.from), this.#emptyAccounts(draft.from)]);
    try {
      return await this.#emptied(draft, held, accounts);
    } catch (error) {
      const isStuck = error instanceof TransferRefusedError && error.reason === 'rejected' && accounts.length > 0;
      if (!isStuck) throw error;
      return this.#emptied(draft, held, []);
    }
  }

  async #emptied(
    { chain, from, to, amount }: EmptyingDraft,
    held: bigint,
    accounts: readonly EmptyAccount[],
  ): Promise<UnsignedTransfer> {
    const rents = accounts.reduce((sum, { lamports }) => sum + lamports, 0n);
    const sentWith = (fee: bigint): bigint => {
      // The fee is taken before anything is closed.
      const spare = held - fee;
      if (spare < 0n || (amount !== 'max' && amount > spare)) {
        refuse('insufficient-funds', 'Not enough SOL for this amount and the network fee');
      }
      const sent = (amount === 'max' ? spare : amount) + rents;
      return sent > 0n ? sent : refuse('insufficient-funds', 'Not enough SOL to pay the network fee');
    };
    const closing = accounts.map(({ program, address }) => instructions.closeAccount(program, address, from));
    const writable = [from, to, ...accounts.map(({ address }) => address)];
    const { fee, transaction } = await this.#built(from, writable, (asked) => [
      ...closing,
      instructions.systemTransfer(from, to, sentWith(asked)),
    ]);
    return { chain, asset: SOL, amount: sentWith(fee), fee, maxFee: fee, transaction };
  }

  /**
   * A message with its budget sized by a simulation. `list` is told the fee, as what is sent may depend on it; the
   * final message is run again, since the network checks what is left on each account.
   */
  async #built(
    payer: string,
    writable: readonly string[],
    list: (fee: bigint) => readonly Instruction[],
  ): Promise<{ readonly fee: bigint; readonly transaction: string }> {
    const [blockhash, price] = await Promise.all([this.#rpc.blockhash(), this.#rpc.priorityPrice(writable)]);
    const compile = (limit: number): Uint8Array => {
      const budget = [instructions.computeLimit(limit), instructions.computePrice(price)];
      return compileLegacyMessage(payer, [...budget, ...list(feeOf(limit, price))], blockhash);
    };
    const units = await this.#rpc.simulate(compile(MAX_COMPUTE_UNITS), MAX_COMPUTE_UNITS, 'call');
    const limit = limitFor(units, MAX_COMPUTE_UNITS);
    const message = compile(limit);
    await this.#rpc.simulate(message, limit, 'call');
    return { fee: feeOf(limit, price), transaction: base64.encode(message) };
  }

  async #emptyAccounts(owner: string): Promise<EmptyAccount[]> {
    const options = { encoding: 'jsonParsed', commitment: 'confirmed' };
    const answers = await Promise.all(
      TOKEN_PROGRAMS.map((programId) =>
        this.#rpc.call('getTokenAccountsByOwner', [owner, { programId }, options], TokenAccounts),
      ),
    );
    return answers
      .flatMap(({ value }) => value)
      .filter(({ account }) => BigInt(account.data.parsed.info.tokenAmount.amount) === 0n)
      .slice(0, MOST_CLOSED)
      .map(({ pubkey, account }) => ({ address: pubkey, program: account.owner, lamports: account.lamports }));
  }

  /** The token program a coin belongs to. */
  async #programOf(mint: string): Promise<string> {
    const program = await this.#ownerOf(mint);
    return program !== undefined && isTokenProgram(program)
      ? program
      : refuse('unsupported', 'This is not a token of a known program');
  }

  /** The program an account belongs to; undefined for one that does not exist. */
  async #ownerOf(account: string): Promise<string | undefined> {
    const params = [account, { encoding: 'base64', commitment: 'confirmed' }];
    return (await this.#rpc.call('getAccountInfo', params, Owned)).value?.owner;
  }

  #check(chain: ChainId): void {
    if (chain !== SOLANA_MAINNET) refuse('unsupported', 'Token accounts are only on Solana');
  }
}
