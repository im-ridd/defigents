import {
  SwapRefusedError,
  type BuiltSwap,
  type ChainId,
  type SolanaInstruction,
  type SolanaLookupTable,
  type SwapQuote,
  type SwapRequest,
  type SwapRouteProvider,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { checkRequest, QUOTE_LIFETIME_MS, readAnswer, solanaMint } from './assets.ts';

/** Jupiter's Swap API V2 (ADR 0042): `/build` gives the raw instructions and takes no fee of its own. */
export const JUPITER_API = 'https://api.jup.ag/swap/v2';
/** Jupiter's aggregator program (v6): the swap instruction must call it. */
export const JUPITER_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
export const SOLANA_MAINNET_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
/** Its answers with HTTP 400 carry the reason in the body. */
export const JUPITER_ANSWERED_STATUSES = [400] as const;

/**
 * The swap instructions the signer decodes (Anchor discriminators): exact input only. Their fixed
 * fields come first: (shared: one id byte) in_amount u64, quoted_out_amount u64, slippage_bps u16,
 * platform_fee_bps u16, positive_slippage_bps u16. `walletAccounts` are the indices of the accounts
 * the signer reads (authority, source, destination): they stay out of the lookup tables.
 */
const ROUTES = new Map([
  ['d19853937cfed8e9', { name: 'shared_accounts_route_v2', offset: 9, walletAccounts: [1, 2, 5] }],
]);
/**
 * Only the route where Jupiter's program takes what the pools give and pays the wallet itself. In the plain one a pool
 * can pay an account other than the one the route names, and the program does not notice (both simulated on mainnet,
 * 2026-12-30). The dynamic step does not go with it; without it the price changes by about 0.01%.
 */
const SHARED_ROUTE = { useSharedAccounts: 'true', dynamicSwap: 'false' };
/** From 2027-02-01 Jupiter answers for another kind of transaction, without lookup tables, unless told. */
const TRANSACTION_VERSION = '0';
const BPS = 10_000n;
/** `Transfer` of the token programs. */
const TRANSFER = 3;

const Integer = z.string().regex(/^\d+$/u);
const Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/u);
const Instruction = z.object({
  programId: Address,
  accounts: z.array(z.object({ pubkey: Address, isSigner: z.boolean(), isWritable: z.boolean() })),
  data: z.base64(),
});
const Refusal = z.object({ error: z.string() });
const BuildAnswer = z.object({
  inputMint: Address,
  outputMint: Address,
  inAmount: Integer,
  outAmount: Integer,
  otherAmountThreshold: Integer,
  swapMode: z.string(),
  slippageBps: z.number().int(),
  setupInstructions: z.array(Instruction),
  swapInstruction: Instruction,
  cleanupInstruction: Instruction.nullish(),
  otherInstructions: z.array(Instruction).nullish(),
  tipInstruction: Instruction.nullish(),
  addressesByLookupTableAddress: z.record(Address, z.array(Address)).nullish(),
});
type BuildAnswer = z.infer<typeof BuildAnswer>;

export interface JupiterRoutesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  /** The free key of Jupiter's portal raises the limit; without one, half a request a second. */
  readonly apiKey?: string | undefined;
  readonly clock?: Clock | undefined;
}

function instruction(raw: z.infer<typeof Instruction>): SolanaInstruction {
  return {
    program: raw.programId,
    accounts: raw.accounts.map((a) => ({ address: a.pubkey, signer: a.isSigner, writable: a.isWritable })),
    data: raw.data,
  };
}

/** The fixed fields of the swap instruction, as the program will read them. */
function swapFields(
  data: Uint8Array,
): { inAmount: bigint; quoted: bigint; slippage: number; fees: number } | undefined {
  const route = ROUTES.get(Buffer.from(data.subarray(0, 8)).toString('hex'));
  if (route === undefined || data.length < route.offset + 22) return undefined;
  const view = Buffer.from(data);
  return {
    inAmount: view.readBigUInt64LE(route.offset),
    quoted: view.readBigUInt64LE(route.offset + 8),
    slippage: view.readUInt16LE(route.offset + 16),
    fees: view.readUInt16LE(route.offset + 18) + view.readUInt16LE(route.offset + 20),
  };
}

/**
 * A transfer of `least` from the account that receives the swap to itself, right after it: it moves nothing, and fails
 * the whole transaction when the account holds less. An address of ours starts empty, so it proves that the swap arrived
 * without relying on Jupiter's program: the signer asks for it there.
 */
function arrivalProof(wallet: string, setup: readonly SolanaInstruction[], least: bigint, destination?: string) {
  const opened = setup.find((i) => i.accounts[1]?.address === destination && i.accounts.length === 6);
  const program = opened?.accounts[5]?.address;
  if (destination === undefined || program === undefined) {
    throw new SwapRefusedError('no-route', 'Jupiter did not say which account receives the swap');
  }
  const data = Buffer.alloc(9);
  data.writeUInt8(TRANSFER);
  data.writeBigUInt64LE(least, 1);
  const account = { address: destination, signer: false, writable: true };
  const accounts = [account, account, { address: wallet, signer: true, writable: false }];
  return { program, accounts, data: data.toString('base64') };
}

/**
 * Swap routes through Jupiter on Solana. One `/build` call gives the quote and the instructions for
 * the wallet, so `quote` keeps them and `build` only hands them over: the chain's adapter compiles
 * the transaction (with the wallet's accounts outside the lookup tables, for the signer to read).
 */
export class JupiterRoutes implements SwapRouteProvider {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #apiKey: string | undefined;
  readonly #clock: Clock;

  constructor(options: JupiterRoutesOptions) {
    this.id = options.id ?? 'jupiter';
    this.#http = options.http;
    this.#apiKey = options.apiKey;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET_CHAIN;
  }

  async quote(request: SwapRequest): Promise<SwapQuote> {
    if (!this.supportsChain(request.chain)) throw new SwapRefusedError('unsupported', 'Jupiter serves Solana only');
    checkRequest(request);
    const params = new URLSearchParams({
      inputMint: solanaMint(request.chain, request.sell),
      outputMint: solanaMint(request.chain, request.buy),
      amount: request.amount.toString(),
      taker: request.wallet,
      slippageBps: String(request.slippageBps),
      transactionVersion: TRANSACTION_VERSION,
      ...SHARED_ROUTE,
    });
    const body = await this.#http.json({
      url: `${JUPITER_API}/build?${params.toString()}`,
      headers: this.#apiKey === undefined ? {} : { 'x-api-key': this.#apiKey },
    });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) throw new SwapRefusedError('no-route', `Jupiter found no route: ${refusal.data.error}`);
    const answer = readAnswer(this.#http.service, BuildAnswer, body, 'build');
    const minBuy = this.#check(answer, request);
    return {
      provider: this.id,
      chain: request.chain,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy: BigInt(answer.outAmount),
      minBuy,
      networkFeeInBuy: null,
      router: JUPITER_PROGRAM,
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
      raw: answer,
    };
  }

  /** The least output, once the answer is known to be exactly the swap asked, with no fee and nothing extra. */
  #check(answer: BuildAnswer, request: SwapRequest): bigint {
    const invalid = (what: string): never => {
      throw new ProviderError(this.#http.service, 'invalid-response', what);
    };
    if (answer.swapInstruction.programId !== JUPITER_PROGRAM) invalid('the swap does not call Jupiter');
    const fields = swapFields(Buffer.from(answer.swapInstruction.data, 'base64'));
    if (fields === undefined) {
      throw new SwapRefusedError('no-route', 'Jupiter offered a kind of swap the signer does not read');
    }
    const quoted = BigInt(answer.outAmount);
    const minBuy = quoted - (quoted * BigInt(fields.slippage)) / BPS;
    const fits =
      answer.inputMint === solanaMint(request.chain, request.sell) &&
      answer.outputMint === solanaMint(request.chain, request.buy) &&
      answer.swapMode === 'ExactIn' &&
      BigInt(answer.inAmount) === request.amount &&
      fields.inAmount === request.amount &&
      fields.quoted === quoted &&
      fields.slippage === request.slippageBps &&
      fields.fees === 0 &&
      BigInt(answer.otherAmountThreshold) === minBuy &&
      minBuy > 0n;
    if (!fits) invalid('the route is not the swap asked');
    if ((answer.otherInstructions?.length ?? 0) > 0 || answer.tipInstruction) {
      throw new SwapRefusedError('no-route', 'Jupiter asked for instructions the signer does not accept');
    }
    return minBuy;
  }

  build(request: SwapRequest, quote: SwapQuote): Promise<BuiltSwap> {
    const answer = readAnswer(this.#http.service, BuildAnswer, quote.raw, 'kept build');
    const minBuy = this.#check(answer, request);
    const tables: SolanaLookupTable[] = Object.entries(answer.addressesByLookupTableAddress ?? {}).map(
      ([address, addresses]) => ({ address, addresses }),
    );
    const cleanup = answer.cleanupInstruction ? [instruction(answer.cleanupInstruction)] : [];
    const setup = answer.setupInstructions.map(instruction);
    const swap = instruction(answer.swapInstruction);
    const route = ROUTES.get(Buffer.from(answer.swapInstruction.data, 'base64').subarray(0, 8).toString('hex'));
    const routeAccounts = (route?.walletAccounts ?? []).flatMap((i) => swap.accounts[i]?.address ?? []);
    const proof =
      request.recipient === undefined
        ? []
        : [arrivalProof(request.wallet, setup, minBuy, swap.accounts[route?.walletAccounts[2] ?? -1]?.address)];
    const staticAccounts = [
      ...new Set([...[...setup, ...cleanup].flatMap((i) => i.accounts.map((a) => a.address)), ...routeAccounts]),
    ];
    return Promise.resolve({
      provider: this.id,
      chain: request.chain,
      router: JUPITER_PROGRAM,
      sellAmount: request.amount,
      minBuy,
      approval: null,
      call: {
        family: 'solana',
        instructions: [...setup, swap, ...proof, ...cleanup],
        lookupTables: tables,
        staticAccounts,
      },
      expiresAt: quote.expiresAt,
    });
  }
}
