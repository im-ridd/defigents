import {
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { checkAmounts, checkRequest, pairNames, QUOTE_LIFETIME_MS, readAnswer, reasonOf, refused } from './shared.ts';

/** NEAR Intents' 1Click API (ADR 0056). */
export const NEAR_INTENTS_API = 'https://1click.chaindefuser.com';
/** Its refusals carry the reason in the body. */
export const NEAR_INTENTS_ANSWERED_STATUSES = [400] as const;

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its name for each coin, from `GET /v0/tokens` on 2026-12-26. No Monero. */
const NAMES: ReadonlyMap<AssetId, string> = new Map([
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
/** How far the price may move before it refunds instead of delivering: 1%. */
const SLIPPAGE_BPS = 100;
/** How long a deposit would be waited for, the field is required even when no address is made. */
const DEPOSIT_WINDOW_MS = 60 * 60 * 1000;

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ message: z.string() });
const Answer = z.object({
  quote: z.object({
    amountIn: Integer,
    amountOut: Integer,
    minAmountOut: Integer,
    timeEstimate: z.number().nonnegative(),
  }),
});
const REASONS = [
  [/too low|minimum swap amount/iu, 'too-small'],
  [/no liquidity|too (?:high|large)|maximum/iu, 'too-large'],
  [/no route|failed to get quote/iu, 'no-route'],
  [/blocked|sanction|compliance/iu, 'blocked'],
] as const;

export interface NearIntentsQuotesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  /** Without one the service answers all the same, and keeps more for itself. */
  readonly apiKey?: string | undefined;
  /** The NEAR account that collects our fee; without one our fee cannot be asked for. */
  readonly feeRecipient?: string | undefined;
  readonly clock?: Clock | undefined;
}

/**
 * Quotes of NEAR Intents, always `dry`: it prices the swap without making a deposit address. Its own
 * fee is inside the amounts, and it keeps part of ours in its place (docs.near-intents.org/resources/fees).
 */
export class NearIntentsQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly #http: HttpClient;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #feeRecipient: string | undefined;
  readonly #clock: Clock;

  constructor(options: NearIntentsQuotesOptions) {
    this.id = options.id ?? 'near-intents';
    this.takesAppFee = options.feeRecipient !== undefined;
    this.#http = options.http;
    this.#headers = options.apiKey === undefined ? {} : { 'x-api-key': options.apiKey };
    this.#feeRecipient = options.feeRecipient;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== buy && NAMES.has(sell) && NAMES.has(buy);
  }

  #fee(request: DepositSwapRequest): object {
    if (request.appFeeBps === 0) return {};
    if (this.#feeRecipient === undefined) {
      throw new DepositSwapRefusedError('unsupported', 'No account to collect our fee on NEAR Intents');
    }
    return { appFees: [{ recipient: this.#feeRecipient, fee: request.appFeeBps }] };
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    checkRequest(request);
    const names = pairNames(NAMES, request);
    const now = this.#clock.now();
    const body = await this.#http.json({
      url: `${NEAR_INTENTS_API}/v0/quote`,
      method: 'POST',
      headers: this.#headers,
      body: {
        dry: true,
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
        deadline: new Date(now + DEPOSIT_WINDOW_MS).toISOString(),
        ...this.#fee(request),
      },
    });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { message } = refusal.data;
      throw refused('NEAR Intents', reasonOf(message, REASONS), message);
    }
    const { quote } = readAnswer(this.#http.service, Answer, body, 'quote');
    const expectedBuy = BigInt(quote.amountOut);
    checkAmounts(this.#http.service, request, BigInt(quote.amountIn), expectedBuy);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: BigInt(quote.minAmountOut),
      appFeeBps: request.appFeeBps,
      seconds: Math.round(quote.timeEstimate),
      expiresAt: new Date(now + QUOTE_LIFETIME_MS),
    };
  }
}
