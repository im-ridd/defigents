import {
  decimal,
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapMinimum,
  type DepositSwapOpener,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
  type OpenedDepositSwap,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import {
  checkAmounts,
  checkRequest,
  hasPair,
  minimumUnits,
  openingWindow,
  pairNames,
  QUOTE_LIFETIME_MS,
  readAnswer,
  reasonOf,
  refused,
  worthOf,
  type SwapCoinNames,
} from './shared.ts';

/** NEAR Intents' 1Click API (ADR 0056). */
export const NEAR_INTENTS_API = 'https://1click.chaindefuser.com';
/** Its refusals carry the reason in the body. */
export const NEAR_INTENTS_ANSWERED_STATUSES = [400] as const;

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its name for each coin, from `GET /v0/tokens` on 2026-12-26. No Monero. */
export const NEAR_INTENTS_NAMES: ReadonlyMap<AssetId, string> = new Map([
  [btc.asset, 'nep141:btc.omft.near'],
  [eth.asset, 'nep141:eth.omft.near'],
  [sol.asset, 'nep141:sol.omft.near'],
  [ltc.asset, 'nep141:ltc.omft.near'],
  [usdtTron.asset, 'nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near'],
  [usdcArbitrum.asset, 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near'],
  [ethArbitrum.asset, 'nep141:arb.omft.near'],
  [usdcEthereum.asset, 'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near'],
  [usdcSolana.asset, 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near'],
]);
/** Its names of the coins above and of the others in its list. */
export const nearIntentsNames = (listed: SwapCoinNames | undefined): Pick<ReadonlyMap<AssetId, string>, 'get'> => ({
  get: (asset) => NEAR_INTENTS_NAMES.get(asset) ?? listed?.(asset),
});
/** How far the price may move before it refunds instead of delivering: 1%. */
const SLIPPAGE_BPS = 100;
/** The most it lets an app ask for, half of which stays with it: more is a 400 (tried on 2026-12-29). */
export const NEAR_INTENTS_MAX_FEE_BPS = 500;
/** How long a deposit would be waited for, the field is required even when no address is made. */
const QUOTE_WINDOW_MS = 60 * 60 * 1000;
/** The service may cut the milliseconds of a deadline. */
const DEADLINE_ROUNDING_MS = 1000;

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ message: z.string() });
const Quote = z.object({
  amountIn: Integer,
  amountOut: Integer,
  minAmountOut: Integer,
  amountInUsd: z.string().nullish(),
  amountOutUsd: z.string().nullish(),
  timeEstimate: z.number().nonnegative(),
});
const Answer = z.object({ quote: Quote });
const Opened = z.object({
  quote: Quote.extend({
    depositAddress: z.string().min(1).max(120),
    /** A forgotten memo loses the deposit: an address that asks for one is never shown (ADR 0056, section 4). */
    depositMemo: z.null().optional(),
    deadline: z.iso.datetime(),
  }),
  /** The request as the service understood it. */
  quoteRequest: z.object({
    dry: z.literal(false),
    originAsset: z.string(),
    destinationAsset: z.string(),
    amount: z.string(),
    recipient: z.string(),
    refundTo: z.string(),
  }),
  signature: z.string().min(1),
  correlationId: z.string().min(1).max(100),
});
const REASONS = [
  [/too low|minimum swap amount/iu, 'too-small'],
  [/no liquidity|too (?:high|large)|maximum/iu, 'too-large'],
  [/no route|failed to get quote|pair is not available/iu, 'no-route'],
  [/blocked|sanction|compliance/iu, 'blocked'],
] as const;
/** "Temporary swap limits: minimum swap amount is $100", seen on all that leaves Tron (2027-01-02). */
const MINIMUM_USD = /minimum swap amount is \$(\d[\d,]{0,11}(?:\.\d{1,8})?)/iu;
/** "Amount is too low for bridge, try at least 8300": in the coin sent, whichever side asks for it. */
const MINIMUM_UNITS = /try at least (\d{1,78})/iu;

function minimumIn(message: string): DepositSwapMinimum | undefined {
  const usd = MINIMUM_USD.exec(message)?.[1];
  return usd === undefined ? minimumUnits(message, MINIMUM_UNITS) : { usd: decimal(usd.replaceAll(',', '')) };
}

export interface NearIntentsOptions {
  readonly id?: string;
  readonly http: HttpClient;
  /** Without one the service answers all the same, and keeps more for itself. */
  readonly apiKey?: string | undefined;
  /** The NEAR account that collects our fee; without one our fee cannot be asked for. */
  readonly feeRecipient?: string | undefined;
  /** The coins of its list, besides the ones known here. */
  readonly names?: SwapCoinNames | undefined;
  readonly clock?: Clock | undefined;
}

/** What a price and an opening share: the request, the refusals and the amounts. */
class NearIntentsApi {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly names: ReturnType<typeof nearIntentsNames>;
  readonly clock: Clock;
  readonly #http: HttpClient;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #feeRecipient: string | undefined;

  constructor(options: NearIntentsOptions) {
    this.id = options.id ?? 'near-intents';
    this.takesAppFee = options.feeRecipient !== undefined;
    this.names = nearIntentsNames(options.names);
    this.clock = options.clock ?? systemClock;
    this.#http = options.http;
    this.#headers = options.apiKey === undefined ? {} : { 'x-api-key': options.apiKey };
    this.#feeRecipient = options.feeRecipient;
  }

  get service(): string {
    return this.#http.service;
  }

  /** The recipient of the options is only to ask prices with: a real swap pays the account of its request. */
  #fee(request: DepositSwapRequest, dry: boolean): object {
    if (request.appFeeBps === 0) return {};
    const recipient = request.feeTo ?? (dry ? this.#feeRecipient : undefined);
    if (recipient === undefined) {
      throw new DepositSwapRefusedError('unsupported', 'No account to collect our fee on NEAR Intents');
    }
    if (request.appFeeBps > NEAR_INTENTS_MAX_FEE_BPS) {
      throw new DepositSwapRefusedError('fee-too-high', 'NEAR Intents allows a fee of 5% at most');
    }
    return { appFees: [{ recipient, fee: request.appFeeBps }] };
  }

  /** The service's answer to a request, not read yet; a no is a `DepositSwapRefusedError`. */
  async ask(request: DepositSwapRequest, dry: boolean, deadline: number): Promise<unknown> {
    checkRequest(request);
    const names = pairNames(this.names, request);
    const body = await this.#http.json({
      url: `${NEAR_INTENTS_API}/v0/quote`,
      method: 'POST',
      headers: this.#headers,
      body: {
        dry,
        swapType: 'EXACT_INPUT',
        slippageTolerance: SLIPPAGE_BPS,
        originAsset: names.sell,
        depositType: 'ORIGIN_CHAIN',
        destinationAsset: names.buy,
        amount: request.amount.toString(),
        refundTo: request.refundTo,
        refundType: 'ORIGIN_CHAIN',
        recipient: request.recipient,
        recipientType: 'DESTINATION_CHAIN',
        deadline: new Date(deadline).toISOString(),
        ...this.#fee(request, dry),
      },
    });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { message } = refusal.data;
      throw refused('NEAR Intents', reasonOf(message, REASONS), message, minimumIn(message));
    }
    return body;
  }

  amounts(request: DepositSwapRequest, quote: z.infer<typeof Quote>, now: number): DepositSwapQuote {
    const expectedBuy = BigInt(quote.amountOut);
    checkAmounts(this.service, request, BigInt(quote.amountIn), expectedBuy);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: BigInt(quote.minAmountOut),
      appFeeBps: request.appFeeBps,
      seconds: Math.round(quote.timeEstimate),
      worth: worthOf(quote.amountInUsd, quote.amountOutUsd),
      expiresAt: new Date(now + QUOTE_LIFETIME_MS),
    };
  }
}

/**
 * Quotes of NEAR Intents, always `dry`: it prices the swap without making a deposit address. Its own
 * fee is inside the amounts, and it keeps part of ours in its place (docs.near-intents.org/resources/fees).
 */
export class NearIntentsQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly #api: NearIntentsApi;

  constructor(options: NearIntentsOptions) {
    this.#api = new NearIntentsApi(options);
    this.id = this.#api.id;
    this.takesAppFee = this.#api.takesAppFee;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return hasPair(this.#api.names, sell, buy);
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    const now = this.#api.clock.now();
    const body = await this.#api.ask(request, true, now + QUOTE_WINDOW_MS);
    return this.#api.amounts(request, readAnswer(this.#api.service, Answer, body, 'quote').quote, now);
  }
}

/** Opens a swap: the same request, no longer `dry`, and the service makes a deposit address for it alone. */
export class NearIntentsSwaps implements DepositSwapOpener {
  readonly id: string;
  readonly #api: NearIntentsApi;

  constructor(options: NearIntentsOptions) {
    this.#api = new NearIntentsApi(options);
    this.id = this.#api.id;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return hasPair(this.#api.names, sell, buy);
  }

  async open(request: DepositSwapRequest): Promise<OpenedDepositSwap> {
    const api = this.#api;
    const names = pairNames(api.names, request);
    const now = api.clock.now();
    const { depositBefore, deadline } = openingWindow(request.sell, now);
    const body = await api.ask(request, false, deadline);
    const { quote, quoteRequest, correlationId } = readAnswer(api.service, Opened, body, 'opened swap');
    const sameSwap =
      quoteRequest.originAsset === names.sell &&
      quoteRequest.destinationAsset === names.buy &&
      quoteRequest.amount === request.amount.toString() &&
      quoteRequest.recipient === request.recipient &&
      quoteRequest.refundTo === request.refundTo;
    if (!sameSwap) throw new ProviderError(api.service, 'invalid-response', 'opened another swap');
    // An earlier deadline than the one asked for would leave a late deposit without a swap.
    if (Date.parse(quote.deadline) < deadline - DEADLINE_ROUNDING_MS) {
      throw new ProviderError(api.service, 'invalid-response', 'a deadline too close');
    }
    return {
      ...api.amounts(request, quote, now),
      depositAddress: quote.depositAddress,
      reference: correlationId,
      proof: JSON.stringify(body),
      depositBefore: new Date(depositBefore),
    };
  }
}
