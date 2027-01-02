import type { DecimalString } from '../decimal.ts';
import { DomainError } from '../errors.ts';
import type { AssetId } from '../ids/caip.ts';
import type { OwnSwapKeep } from './own-swap-keep.ts';
import { keepOn } from './providers.ts';

/**
 * Swaps with a deposit address (ADR 0056): the user sends coins to an address the service makes, and
 * the service delivers the other coin straight to the recipient. Nothing here is signed or held by us,
 * unlike `SwapRouteProvider`, whose routes a managed wallet signs. Opening one is in `opening.ts`.
 */

export interface DepositSwapRequest {
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Base units of `sell` that reach the deposit address. */
  readonly amount: bigint;
  /** Who receives `buy`, and who gets `sell` back when the swap fails: both the user's, never ours. */
  readonly recipient: string;
  readonly refundTo: string;
  /**
   * Who really receives, when `recipient` is only a public address to ask with. Told to our own routes alone, which
   * read on the chain what paying them costs: no service hears of it before a swap is opened.
   */
  readonly arrivesAt?: string | undefined;
  /**
   * Our fee, in basis points, asked to the service with the quote and never added afterwards: some
   * services keep a part of it in place of their own fee, so the user's cost does not grow by all of it.
   */
  readonly appFeeBps: number;
  /** Where the service sends our fee. A price can be asked without; a swap with a fee is never opened without. */
  readonly feeTo?: string | undefined;
}

/** Of a deposit in the network's own coin, the gas that was put aside and is not spent. */
export interface ComesBack {
  /** Base units of `sell`, sent to the refund address when the swap is over. */
  readonly amount: bigint;
  /** What that is worth in base units of `buy`, at the price of the same swap. */
  readonly worth: bigint;
}

export interface DepositSwapQuote {
  /** The adapter's id. */
  readonly provider: string;
  readonly sell: AssetId;
  readonly buy: AssetId;
  readonly sellAmount: bigint;
  /** What should reach the recipient, every cost of the service and of the arrival network taken out. */
  readonly expectedBuy: bigint;
  /** The least it delivers before refunding instead; null when the service promises none. */
  readonly minBuy: bigint | null;
  /** The fee of ours the amounts already include. */
  readonly appFeeBps: number;
  /** Of a swap through an address of ours, the parts of the amounts' costs that would come to us. */
  readonly keeps?: OwnSwapKeep | undefined;
  /** Of what is taken out, in base units of `buy`: the opening of the account where the recipient will hold it. */
  readonly accountCost?: bigint | undefined;
  /** Besides `expectedBuy`, and never more than what really comes back. */
  readonly comesBack?: ComesBack | undefined;
  /** Seconds from the deposit to the delivery, as the service estimates them. */
  readonly seconds: number | null;
  /** What the service says the two amounts are worth, in dollars: used only where the market price is not known. */
  readonly worth?: { readonly sent: DecimalString; readonly received: DecimalString } | undefined;
  readonly expiresAt: Date;
}

/** Quotes only: asking never creates an order or an address. */
export interface DepositSwapQuoter {
  readonly id: string;
  /** Whether the service can take a fee of ours out of the swap. */
  readonly takesAppFee: boolean;
  supports(sell: AssetId, buy: AssetId): boolean;
  /** What the service offers now; a pair, an amount or an address it does not take is a `DepositSwapRefusedError`. */
  quote(request: DepositSwapRequest): Promise<DepositSwapQuote>;
}

export type DepositSwapRefusal =
  /** The service does not serve this pair, or cannot take our fee. */
  | 'unsupported'
  | 'too-small'
  /** More than the service has or allows for the pair right now. */
  | 'too-large'
  | 'no-route'
  /** The fee asked for is above what the service lets us take. */
  | 'fee-too-high'
  /** An address the service's checks do not let through. */
  | 'blocked'
  | 'rejected';

/** The least a service takes, as it tells it: in dollars, or in base units of the coin sent. */
export type DepositSwapMinimum = { readonly usd: DecimalString } | { readonly units: bigint };

interface DepositSwapRefusedOptions extends ErrorOptions {
  readonly minimum?: DepositSwapMinimum | undefined;
}

/** The service answered no: the user's concern, unlike an outage. */
export class DepositSwapRefusedError extends DomainError {
  readonly code = 'DEPOSIT_SWAP_REFUSED';
  readonly reason: DepositSwapRefusal;
  /** Of an amount that is too small, when the service tells how much it takes. */
  readonly minimum: DepositSwapMinimum | undefined;

  constructor(reason: DepositSwapRefusal, message: string, options?: DepositSwapRefusedOptions) {
    super(message, options);
    this.reason = reason;
    this.minimum = options?.minimum;
  }
}

export type DepositSwapExclusion =
  'other-pair' | 'other-amount' | 'other-fee' | 'expired' | 'inconsistent' | 'no-minimum';

export interface DepositSwapRanking {
  /** Usable quotes, best for the user first. */
  readonly ranked: readonly DepositSwapQuote[];
  readonly excluded: readonly { readonly provider: string; readonly reason: DepositSwapExclusion }[];
}

function exclusionOf(
  quote: DepositSwapQuote,
  request: DepositSwapRequest,
  now: Date,
): DepositSwapExclusion | undefined {
  if (quote.sell !== request.sell || quote.buy !== request.buy) return 'other-pair';
  if (quote.sellAmount !== request.amount) return 'other-amount';
  if (quote.appFeeBps !== keepOn(quote.provider, request.appFeeBps)) return 'other-fee';
  if (quote.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (quote.minBuy === null) return 'no-minimum';
  if (quote.minBuy <= 0n || quote.minBuy > quote.expectedBuy) return 'inconsistent';
  return undefined;
}

/** Descending on bigints, for `toSorted`. */
function mostFirst(a: bigint, b: bigint): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}

/** All that is the user's in the end, in base units of `buy`: what arrives, and what comes back. */
export const leftToUser = ({ expectedBuy, comesBack }: Pick<DepositSwapQuote, 'expectedBuy' | 'comesBack'>): bigint =>
  expectedBuy + (comesBack?.worth ?? 0n);

/**
 * The services in the order the user would choose: the one that leaves them the most first, then the fastest, then the
 * higher minimum, then the name, so the same quotes always give the same order. What we earn is never
 * part of it (ADR 0056).
 */
export function rankDepositSwapQuotes(
  quotes: readonly DepositSwapQuote[],
  request: DepositSwapRequest,
  now: Date,
): DepositSwapRanking {
  const ranked: DepositSwapQuote[] = [];
  const excluded: { provider: string; reason: DepositSwapExclusion }[] = [];
  for (const quote of quotes) {
    const reason = exclusionOf(quote, request, now);
    if (reason === undefined) ranked.push(quote);
    else excluded.push({ provider: quote.provider, reason });
  }
  ranked.sort(
    (a, b) =>
      mostFirst(leftToUser(a), leftToUser(b)) ||
      secondsOf(a) - secondsOf(b) ||
      mostFirst(a.minBuy ?? 0n, b.minBuy ?? 0n) ||
      a.provider.localeCompare(b.provider),
  );
  return { ranked, excluded };
}

/** An unknown time comes after any known one. */
function secondsOf(quote: DepositSwapQuote): number {
  return quote.seconds ?? Number.MAX_SAFE_INTEGER;
}
