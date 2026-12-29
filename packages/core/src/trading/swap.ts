import { DomainError } from '../errors.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { ChainScopedProvider } from '../portfolio/ports.ts';

/**
 * Swaps through an aggregator (ADR 0042): quote, then the router call the chain's adapter makes a
 * transaction of; the signer decodes it and checks router, recipient, tokens and the least it gives.
 * No order book: limits and stops on swaps are synthetic, carried out by the engine with a fresh quote.
 */

export interface SwapRequest {
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Base units of `sell`. */
  readonly amount: bigint;
  /** The address that sends, and receives unless there is a `recipient`. */
  readonly wallet: string;
  /**
   * Who the swap is for when a deposit address of ours makes it (ADR 0063). An EVM router pays them directly. On Solana
   * the wallet keeps what it buys, and the call ends by proving that it arrived: delivering it is a second step.
   */
  readonly recipient?: string;
  /** Slippage allowed against the quote: sets the least the swap gives. */
  readonly slippageBps: number;
}

export interface SwapQuote {
  /** The adapter's id. */
  readonly provider: string;
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  readonly sellAmount: bigint;
  /** What the route should give, and the least it may (base units of `buy`). */
  readonly expectedBuy: bigint;
  readonly minBuy: bigint;
  /** Network cost valued in `buy`, when the provider estimates it: ranks routes on what is left. */
  readonly networkFeeInBuy: bigint | null;
  /** The contract or program the transaction calls. */
  readonly router: string;
  readonly expiresAt: Date;
  /** The provider's own answer, for `build`. */
  readonly raw: unknown;
}

/** An allowance the router needs first (EVM tokens): exact amount, never unlimited. */
export interface SwapApproval {
  /** Lowercase token contract. */
  readonly token: string;
  /** Lowercase address allowed to take it: the router. */
  readonly spender: string;
  readonly amount: bigint;
}

/** An account an instruction touches, as Solana writes it. */
export interface SolanaAccountMeta {
  readonly address: string;
  readonly signer: boolean;
  readonly writable: boolean;
}

/** One instruction of a Solana transaction: program, accounts and data (base64). */
export interface SolanaInstruction {
  readonly program: string;
  readonly accounts: readonly SolanaAccountMeta[];
  readonly data: string;
}

/** A lookup table and the addresses it holds, as the route says (the chain has the last word). */
export interface SolanaLookupTable {
  readonly address: string;
  readonly addresses: readonly string[];
}

/**
 * What a route asks the chain to run, before any network detail (nonce, fees, blockhash): the
 * chain's own adapter turns it into a transaction, simulates it and hands it to the signer.
 */
export type SwapCall =
  | {
      readonly family: 'eip155';
      /** Lowercase router address. */
      readonly to: string;
      /** Calldata, `0x` hex. */
      readonly data: string;
      /** Coin attached: the amount sold when it is the chain's coin, zero otherwise. */
      readonly value: bigint;
    }
  | {
      readonly family: 'solana';
      /** Setup (token accounts, wrapping SOL), the swap, then the cleanup, in order. */
      readonly instructions: readonly SolanaInstruction[];
      readonly lookupTables: readonly SolanaLookupTable[];
      /**
       * Accounts the signer must read in the message, never taken from a lookup table: the wallet's
       * own token accounts and whatever the route names on its behalf. Programs are always written out.
       */
      readonly staticAccounts: readonly string[];
    };

/** An accepted quote made ready to run for the request's wallet. */
export interface BuiltSwap {
  readonly provider: string;
  readonly chain: ChainId;
  readonly router: string;
  readonly sellAmount: bigint;
  /** The least the call gives who receives, as written in it. */
  readonly minBuy: bigint;
  readonly approval: SwapApproval | null;
  readonly call: SwapCall;
  /** After this the route is stale: quote again. */
  readonly expiresAt: Date;
}

export interface SwapRouteProvider extends ChainScopedProvider {
  /** A route for the request; none is a `SwapRefusedError` with `no-route`. */
  quote(request: SwapRequest): Promise<SwapQuote>;
  /** The call of an accepted quote, built for the request's wallet. */
  build(request: SwapRequest, quote: SwapQuote): Promise<BuiltSwap>;
}

export type SwapRefusal = 'unsupported' | 'no-route' | 'insufficient-funds' | 'rejected';

/** A swap that cannot happen as asked: the user's concern, unlike an outage. */
export class SwapRefusedError extends DomainError {
  readonly code = 'SWAP_REFUSED';
  readonly reason: SwapRefusal;

  constructor(reason: SwapRefusal, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

export interface QuoteRanking {
  /** Usable quotes, best first: the rest are the fallbacks if the first cannot be built. */
  readonly ranked: readonly SwapQuote[];
  readonly rejected: readonly { readonly provider: string; readonly reason: string }[];
}

/** What the route leaves once its network cost is paid (expected output when the cost is unknown). */
function netBuy(quote: SwapQuote): bigint {
  return quote.expectedBuy - (quote.networkFeeInBuy ?? 0n);
}

function unusable(quote: SwapQuote, request: SwapRequest, minimum: bigint, now: Date): string | undefined {
  if (quote.chain !== request.chain || quote.sell !== request.sell || quote.buy !== request.buy) return 'other pair';
  if (quote.sellAmount !== request.amount) return 'other amount';
  if (quote.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (quote.minBuy <= 0n || quote.minBuy > quote.expectedBuy) return 'inconsistent amounts';
  if (quote.minBuy < minimum) return 'below the worst price accepted';
  return undefined;
}

/**
 * Picks among the providers' quotes (the idea of CRYPTO MANAGER's route ranking): the most left after
 * network cost wins; ties go to the higher guaranteed output, then to the provider's name, so the same
 * quotes always give the same order. `minimum` is the least the mandate accepts.
 */
export function rankSwapQuotes(
  quotes: readonly SwapQuote[],
  request: SwapRequest,
  minimum: bigint,
  now: Date,
): QuoteRanking {
  const rejected: { provider: string; reason: string }[] = [];
  const usable: SwapQuote[] = [];
  for (const quote of quotes) {
    const reason = unusable(quote, request, minimum, now);
    if (reason === undefined) usable.push(quote);
    else rejected.push({ provider: quote.provider, reason });
  }
  const ranked = usable.toSorted((a, b) => {
    const net = netBuy(b) - netBuy(a);
    if (net !== 0n) return net > 0n ? 1 : -1;
    if (a.minBuy !== b.minBuy) return a.minBuy > b.minBuy ? -1 : 1;
    return a.provider.localeCompare(b.provider);
  });
  return { ranked, rejected };
}

const BPS = 10_000n;

/**
 * The least a swap of `amount` must give under a mandate that sells up to `maxSell` for at least
 * `minBuy` in proportion, rounded up: the signer checks the same with integers.
 */
export function mandateMinimum(minBuy: bigint, maxSell: bigint, amount: bigint): bigint {
  if (maxSell <= 0n || amount <= 0n) throw new RangeError('amounts must be positive');
  return (minBuy * amount + maxSell - 1n) / maxSell;
}

/**
 * The slippage that keeps a route's least output at or above `minimum` when the price moved since
 * the user's quote: what is left between the expected output and the minimum, never more than the
 * slippage the user allowed. Undefined when nothing is left (the price moved past the worst accepted).
 */
export function tightenedSlippage(expectedBuy: bigint, minimum: bigint, allowedBps: number): number | undefined {
  if (expectedBuy <= minimum || expectedBuy <= 0n) return undefined;
  const room = Number(((expectedBuy - minimum) * BPS) / expectedBuy);
  const bps = Math.min(room, allowedBps);
  return bps >= 1 ? bps : undefined;
}
