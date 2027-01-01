import { TransferRefusedError } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { base64 } from '@scure/base';
import { z } from 'zod';
import { unsignedTransaction } from './message.ts';

/** What every transaction we build asks a node, whatever it does: its blockhash, its price, a run before signing. */

/** Every Solana transaction pays this per signature; ours have one. */
export const SIGNATURE_FEE = 5000n;
/** Compute units a simulation may use, and the most a transfer is given (the signer's ceiling too). */
export const MAX_COMPUTE_UNITS = 400_000;
const COMPUTE_MARGIN_PERCENT = 120;
/** Priority price bounds in micro-lamports per unit: enough to land, never more than 0.0004 SOL. */
const MIN_PRIORITY_PRICE = 10_000n;
const MAX_PRIORITY_PRICE = 1_000_000n;
/** `getRecentPrioritizationFees` takes at most this many accounts. */
const MAX_FEE_ACCOUNTS = 128;

/** Precise JSON: a number when it fits in 2^53, a bigint beyond. */
export const Integer = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]).transform((v) => BigInt(v));
const Blockhash = z.object({ value: z.object({ blockhash: z.string().min(32) }) });
const Lamports = z.object({ value: Integer });
const PriorityFees = z.array(z.object({ prioritizationFee: Integer }));
const Simulation = z.object({
  value: z.object({ err: z.unknown(), unitsConsumed: Integer.optional(), logs: z.array(z.string()).nullish() }),
});

export const refuse = (reason: 'unsupported' | 'insufficient-funds' | 'rejected', message: string): never => {
  throw new TransferRefusedError(reason, message);
};

/** Ascending order of bigints, for `sort`. */
export function ascending(a: bigint, b: bigint): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** What a transaction costs, whatever it does: its signature, and its units at their price. */
export const feeOf = (units: number, price: bigint): bigint =>
  SIGNATURE_FEE + (BigInt(units) * price + 999_999n) / 1_000_000n;

/** The units to ask for: those a simulation used and a fifth more, within the ceiling. */
export const limitFor = (units: number, ceiling: number): number =>
  Math.min(ceiling, Math.ceil((units * COMPUTE_MARGIN_PERCENT) / 100));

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

export class SolanaTransactionRpc {
  readonly #http: HttpClient;
  readonly #url: string;

  /** `http` must be created with `preciseIntegers: true`: lamports arrive as JSON numbers. */
  constructor(http: HttpClient, url: string) {
    this.#http = http;
    this.#url = url;
  }

  async call<S extends z.ZodType>(method: string, params: unknown, schema: S): Promise<z.infer<S>> {
    const parsed = schema.safeParse(await jsonRpc(this.#http, this.#url, method, params));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', `RPC ${method}: bad answer`);
    return parsed.data;
  }

  async blockhash(): Promise<string> {
    return (await this.call('getLatestBlockhash', [{ commitment: 'confirmed' }], Blockhash)).value.blockhash;
  }

  async lamports(owner: string): Promise<bigint> {
    return (await this.call('getBalance', [owner, { commitment: 'confirmed' }], Lamports)).value;
  }

  /** Micro-lamports per unit, as lately paid by whoever wrote to these accounts. */
  async priorityPrice(writable: readonly string[]): Promise<bigint> {
    const fees = await this.call('getRecentPrioritizationFees', [writable.slice(0, MAX_FEE_ACCOUNTS)], PriorityFees);
    return priorityPrice(fees.map((f) => f.prioritizationFee));
  }

  /** The least an account of `size` bytes may hold. */
  rent(size: number): Promise<bigint> {
    return this.call('getMinimumBalanceForRentExemption', [size], Integer);
  }

  /** Runs a message against the chain; returns the compute units it used. `what` it is, for the refusal. */
  async simulate(message: Uint8Array, limit: number, what: 'transfer' | 'call'): Promise<number> {
    const options = { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, commitment: 'confirmed' };
    const { value } = await this.call(
      'simulateTransaction',
      [base64.encode(unsignedTransaction(message)), options],
      Simulation,
    );
    if (value.err !== null && value.err !== undefined) {
      refuse('rejected', `The network says this ${what} would fail: ${simulationError(value.err, value.logs)}`);
    }
    return Number(value.unitsConsumed ?? BigInt(limit));
  }
}
