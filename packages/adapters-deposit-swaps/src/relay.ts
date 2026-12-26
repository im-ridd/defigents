import {
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRefusal,
  type DepositSwapRequest,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { checkAmounts, checkRequest, pairNames, QUOTE_LIFETIME_MS, readAnswer, refused } from './shared.ts';

/** Relay's API (ADR 0056): 50 quotes a minute with a free key, next to none without. */
export const RELAY_API = 'https://api.relay.link';
/** Its refusals carry a code in the body. */
export const RELAY_ANSWERED_STATUSES = [400] as const;

interface RelayName {
  /** Relay numbers every chain, the ones that are not EVM too. */
  readonly chain: number;
  readonly currency: string;
}

const { btc, eth, sol, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its name for each coin, tried on 2026-12-26. No Litecoin, no Monero. */
const NAMES: ReadonlyMap<AssetId, RelayName> = new Map([
  [btc.asset, { chain: 8_253_038, currency: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8' }],
  [eth.asset, { chain: 1, currency: '0x0000000000000000000000000000000000000000' }],
  [sol.asset, { chain: 792_703_809, currency: '11111111111111111111111111111111' }],
  [usdtTron.asset, { chain: 728_126_428, currency: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' }],
  [usdcArbitrum.asset, { chain: 42_161, currency: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }],
  [ethArbitrum.asset, { chain: 42_161, currency: '0x0000000000000000000000000000000000000000' }],
  [usdcEthereum.asset, { chain: 1, currency: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }],
  [usdcSolana.asset, { chain: 792_703_809, currency: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }],
]);

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ message: z.string(), errorCode: z.string() });
const Answer = z.object({
  details: z.object({
    currencyIn: z.object({ amount: Integer }),
    currencyOut: z.object({ amount: Integer, minimumAmount: Integer }),
    timeEstimate: z.number().nonnegative(),
  }),
});
const REASONS: ReadonlyMap<string, DepositSwapRefusal> = new Map([
  ['AMOUNT_TOO_LOW', 'too-small'],
  ['INSUFFICIENT_LIQUIDITY', 'too-large'],
  ['NO_SWAP_ROUTES_FOUND', 'no-route'],
  ['BLOCKED_WALLET_ADDRESS', 'blocked'],
  ['INVALID_INPUT_CURRENCY', 'unsupported'],
  ['INVALID_OUTPUT_CURRENCY', 'unsupported'],
]);

export interface RelayQuotesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly apiKey?: string | undefined;
  /** The EVM address that collects our fee, whatever the chains; without one our fee cannot be asked for. */
  readonly feeRecipient?: string | undefined;
  readonly clock?: Clock | undefined;
}

/** Quotes of Relay, without `useDepositAddress`: it prices the swap and makes no deposit address. */
export class RelayQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly #http: HttpClient;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #feeRecipient: string | undefined;
  readonly #clock: Clock;

  constructor(options: RelayQuotesOptions) {
    this.id = options.id ?? 'relay';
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
      throw new DepositSwapRefusedError('unsupported', 'No address to collect our fee on Relay');
    }
    return { appFees: [{ recipient: this.#feeRecipient, fee: String(request.appFeeBps) }] };
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    checkRequest(request);
    const names = pairNames(NAMES, request);
    const body = await this.#http.json({
      url: `${RELAY_API}/quote/v3`,
      method: 'POST',
      headers: this.#headers,
      body: {
        user: request.refundTo,
        recipient: request.recipient,
        refundTo: request.refundTo,
        originChainId: names.sell.chain,
        originCurrency: names.sell.currency,
        destinationChainId: names.buy.chain,
        destinationCurrency: names.buy.currency,
        amount: request.amount.toString(),
        tradeType: 'EXACT_INPUT',
        ...this.#fee(request),
      },
    });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { errorCode, message } = refusal.data;
      throw refused('Relay', REASONS.get(errorCode) ?? 'rejected', message);
    }
    const { details } = readAnswer(this.#http.service, Answer, body, 'quote');
    const expectedBuy = BigInt(details.currencyOut.amount);
    checkAmounts(this.#http.service, request, BigInt(details.currencyIn.amount), expectedBuy);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: BigInt(details.currencyOut.minimumAmount),
      appFeeBps: request.appFeeBps,
      seconds: Math.round(details.timeEstimate),
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
    };
  }
}
