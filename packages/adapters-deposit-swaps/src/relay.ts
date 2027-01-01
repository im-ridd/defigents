import {
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapOpener,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRefusal,
  type DepositSwapRequest,
  type OpenedDepositSwap,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import {
  checkAmounts,
  checkRequest,
  hasPair,
  openingWindow,
  pairNames,
  QUOTE_LIFETIME_MS,
  readAnswer,
  refused,
  worthOf,
  type SwapCoinNames,
} from './shared.ts';

/** Relay's API (ADR 0056): 50 quotes a minute with a free key, next to none without. */
export const RELAY_API = 'https://api.relay.link';
/** Its refusals carry a code in the body. */
export const RELAY_ANSWERED_STATUSES = [400] as const;

export interface RelayName {
  /** Relay numbers every chain, the ones that are not EVM too. */
  readonly chain: number;
  readonly currency: string;
}

const { btc, eth, sol, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its name for each coin, tried on 2026-12-26. No Litecoin, no Monero. */
export const RELAY_NAMES: ReadonlyMap<AssetId, RelayName> = new Map([
  [btc.asset, { chain: 8_253_038, currency: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8' }],
  [eth.asset, { chain: 1, currency: '0x0000000000000000000000000000000000000000' }],
  [sol.asset, { chain: 792_703_809, currency: '11111111111111111111111111111111' }],
  [usdtTron.asset, { chain: 728_126_428, currency: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' }],
  [usdcArbitrum.asset, { chain: 42_161, currency: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }],
  [ethArbitrum.asset, { chain: 42_161, currency: '0x0000000000000000000000000000000000000000' }],
  [usdcEthereum.asset, { chain: 1, currency: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }],
  [usdcSolana.asset, { chain: 792_703_809, currency: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }],
]);

/** A name of Relay's in one text, as the lists keep it. */
export const relayText = ({ chain, currency }: RelayName): string => `${String(chain)}:${currency}`;

function readRelayText(text: string | undefined): RelayName | undefined {
  const [, chain, currency] = /^(\d+):(.+)$/u.exec(text ?? '') ?? [];
  return chain === undefined || currency === undefined ? undefined : { chain: Number(chain), currency };
}

/** Its names of the coins above and of the others in its list. */
export const relayNames = (listed: SwapCoinNames | undefined): Pick<ReadonlyMap<AssetId, RelayName>, 'get'> => ({
  get: (asset) => RELAY_NAMES.get(asset) ?? readRelayText(listed?.(asset)),
});

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ message: z.string(), errorCode: z.string() });
const Coin = z.object({ chainId: z.number(), address: z.string() });
const Details = z.object({
  currencyIn: z.object({ amount: Integer, amountUsd: z.string().nullish() }),
  currencyOut: z.object({ amount: Integer, minimumAmount: Integer, amountUsd: z.string().nullish() }),
  timeEstimate: z.number().nonnegative(),
});
const Answer = z.object({ details: Details });
const Opened = z.object({
  requestId: z.string().min(1).max(100),
  steps: z.array(z.object({ depositAddress: z.object({ address: z.string().min(1).max(120) }).optional() })).min(1),
  /** The swap as the service understood it. */
  details: Details.extend({
    recipient: z.string(),
    currencyIn: Details.shape.currencyIn.extend({ currency: Coin }),
    currencyOut: Details.shape.currencyOut.extend({ currency: Coin }),
  }),
});
/** How far the price may move before it refunds instead of delivering: 1%, as on NEAR Intents. */
const SLIPPAGE_BPS = 100;

/** EVM addresses come back in either case. */
export const sameText = (a: string, b: string): boolean =>
  a === b || (a.startsWith('0x') && a.toLowerCase() === b.toLowerCase());
export const isRelayCoin = (coin: z.infer<typeof Coin>, name: RelayName): boolean =>
  coin.chainId === name.chain && sameText(coin.address, name.currency);

const REASONS: ReadonlyMap<string, DepositSwapRefusal> = new Map([
  ['AMOUNT_TOO_LOW', 'too-small'],
  ['INSUFFICIENT_LIQUIDITY', 'too-large'],
  ['NO_SWAP_ROUTES_FOUND', 'no-route'],
  ['BLOCKED_WALLET_ADDRESS', 'blocked'],
  ['INVALID_INPUT_CURRENCY', 'unsupported'],
  ['UNSUPPORTED_CURRENCY', 'unsupported'],
  ['INVALID_OUTPUT_CURRENCY', 'unsupported'],
]);

export interface RelayOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly apiKey?: string | undefined;
  /** The EVM address that collects our fee, whatever the chains; without one our fee cannot be asked for. */
  readonly feeRecipient?: string | undefined;
  /** The coins of its list, besides the ones known here. */
  readonly names?: SwapCoinNames | undefined;
  /** Which of them it takes at a deposit address; without, only the ones known here. */
  readonly takes?: ((asset: AssetId) => boolean) | undefined;
  readonly clock?: Clock | undefined;
}

/** What a price and an opening share: the request, the refusals and the amounts. */
class RelayApi {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly names: ReturnType<typeof relayNames>;
  readonly clock: Clock;
  readonly #http: HttpClient;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #feeRecipient: string | undefined;
  readonly #takes: (asset: AssetId) => boolean;

  constructor(options: RelayOptions) {
    this.id = options.id ?? 'relay';
    this.takesAppFee = options.feeRecipient !== undefined;
    this.names = relayNames(options.names);
    this.clock = options.clock ?? systemClock;
    this.#http = options.http;
    this.#headers = options.apiKey === undefined ? {} : { 'x-api-key': options.apiKey };
    this.#feeRecipient = options.feeRecipient;
    this.#takes = (asset) => RELAY_NAMES.has(asset) || options.takes?.(asset) === true;
  }

  get service(): string {
    return this.#http.service;
  }

  /**
   * It delivers many tokens that it does not take at a deposit address: sent there, they are not swapped and may not
   * come back.
   */
  supports(sell: AssetId, buy: AssetId): boolean {
    return hasPair(this.names, sell, buy) && this.#takes(sell);
  }

  /** The recipient of the options is only to ask prices with: a real swap pays the account of its request. */
  #fee(request: DepositSwapRequest, priceOnly: boolean): object {
    if (request.appFeeBps === 0) return {};
    const recipient = request.feeTo ?? (priceOnly ? this.#feeRecipient : undefined);
    if (recipient === undefined) {
      throw new DepositSwapRefusedError('unsupported', 'No address to collect our fee on Relay');
    }
    return { appFees: [{ recipient, fee: String(request.appFeeBps) }] };
  }

  /**
   * The service's answer to a request, not read yet; a no is a `DepositSwapRefusedError`. A price asks for the
   * deposit address too, as `indicativeQuote`, which makes none: what Relay spends to collect a deposit is taken out
   * of what arrives, and without it the price would promise more than the opening gives (0.6% of 5 dollars on
   * Arbitrum, tried on 2026-12-29). The slippage is ours, not the automatic one, so the minimum means the same as on
   * the other services.
   */
  async ask(request: DepositSwapRequest, seconds: number, priceOnly: boolean): Promise<unknown> {
    checkRequest(request);
    if (!this.#takes(request.sell)) {
      throw new DepositSwapRefusedError('unsupported', 'Relay does not take this coin at a deposit address');
    }
    const names = pairNames(this.names, request);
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
        useDepositAddress: true,
        strict: true,
        slippageTolerance: String(SLIPPAGE_BPS),
        ttl: seconds,
        ...(priceOnly ? { indicativeQuote: true } : {}),
        ...this.#fee(request, priceOnly),
      },
    });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { errorCode, message } = refusal.data;
      throw refused('Relay', REASONS.get(errorCode) ?? 'rejected', message);
    }
    return body;
  }

  amounts(request: DepositSwapRequest, details: z.infer<typeof Details>, now: number): DepositSwapQuote {
    const expectedBuy = BigInt(details.currencyOut.amount);
    checkAmounts(this.service, request, BigInt(details.currencyIn.amount), expectedBuy);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: BigInt(details.currencyOut.minimumAmount),
      appFeeBps: request.appFeeBps,
      seconds: Math.round(details.timeEstimate),
      worth: worthOf(details.currencyIn.amountUsd, details.currencyOut.amountUsd),
      expiresAt: new Date(now + QUOTE_LIFETIME_MS),
    };
  }
}

/** How long the address of a request stays good, in seconds. */
const lifetime = (deadline: number, now: number): number => Math.ceil((deadline - now) / 1000);

/** Quotes of Relay: it prices the swap through a deposit address, and makes none. */
export class RelayQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee: boolean;
  readonly #api: RelayApi;

  constructor(options: RelayOptions) {
    this.#api = new RelayApi(options);
    this.id = this.#api.id;
    this.takesAppFee = this.#api.takesAppFee;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return this.#api.supports(sell, buy);
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    const now = this.#api.clock.now();
    const { deadline } = openingWindow(request.sell, now);
    const body = await this.#api.ask(request, lifetime(deadline, now), true);
    return this.#api.amounts(request, readAnswer(this.#api.service, Answer, body, 'quote').details, now);
  }
}

/** Opens a swap on Relay. The address is `strict`: it serves one deposit, and a second one is refunded. */
export class RelaySwaps implements DepositSwapOpener {
  readonly id: string;
  readonly #api: RelayApi;

  constructor(options: RelayOptions) {
    this.#api = new RelayApi(options);
    this.id = this.#api.id;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return this.#api.supports(sell, buy);
  }

  async open(request: DepositSwapRequest): Promise<OpenedDepositSwap> {
    const api = this.#api;
    const names = pairNames(api.names, request);
    const now = api.clock.now();
    const { depositBefore, deadline } = openingWindow(request.sell, now);
    const body = await api.ask(request, lifetime(deadline, now), false);
    const { details, requestId, steps } = readAnswer(api.service, Opened, body, 'opened swap');
    const [address, ...others] = new Set(steps.flatMap(({ depositAddress }) => depositAddress?.address ?? []));
    if (address === undefined || others.length > 0) {
      throw new ProviderError(api.service, 'invalid-response', 'no single deposit address');
    }
    const { currencyIn, currencyOut, recipient } = details;
    const sameSwap =
      isRelayCoin(currencyIn.currency, names.sell) &&
      isRelayCoin(currencyOut.currency, names.buy) &&
      sameText(recipient, request.recipient);
    if (!sameSwap) throw new ProviderError(api.service, 'invalid-response', 'opened another swap');
    return {
      ...api.amounts(request, details, now),
      depositAddress: address,
      reference: requestId,
      proof: JSON.stringify(body),
      depositBefore: new Date(depositBefore),
    };
  }
}
