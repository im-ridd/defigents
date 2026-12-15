import { DomainError } from '../errors.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { ChainScopedProvider } from '../portfolio/ports.ts';

/**
 * Swaps through an aggregator (ADR 0042): quote, then an unsigned transaction for the signer, which
 * decodes it and checks router, recipient, tokens and the least it gives. No order book: limits and
 * stops on swaps are synthetic, carried out by the engine with a fresh quote.
 */

export interface SwapRequest {
  readonly chain: ChainId;
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Base units of `sell`. */
  readonly amount: bigint;
  /** The managed wallet: it sends and it receives (a swap to another address is never built). */
  readonly wallet: string;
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
  readonly token: string;
  readonly spender: string;
  readonly amount: bigint;
}

export interface UnsignedSwap {
  readonly chain: ChainId;
  readonly router: string;
  readonly minBuy: bigint;
  readonly approval: SwapApproval | null;
  /** Unsigned transaction: `0x` hex (EVM) or base64 (Solana). */
  readonly transaction: string;
  /** After this the transaction is no good (Solana blockhash, the route's deadline). */
  readonly expiresAt: Date;
}

export interface SwapRouteProvider extends ChainScopedProvider {
  /** A route for the request; none is a `SwapRefusedError` with `no-route`. */
  quote(request: SwapRequest): Promise<SwapQuote>;
  /** The transaction of an accepted quote, built for the request's wallet. */
  build(request: SwapRequest, quote: SwapQuote): Promise<UnsignedSwap>;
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
