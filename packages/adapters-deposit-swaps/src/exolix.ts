import {
  decimalFromNumber,
  DEPOSIT_SWAP_COINS,
  formatUnits,
  type AssetId,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import {
  checkAmounts,
  checkRequest,
  knownCoin,
  pairNames,
  QUOTE_LIFETIME_MS,
  readAnswer,
  reasonOf,
  refuseAppFee,
  refused,
  unitsDown,
} from './shared.ts';

/** Exolix's API (ADR 0056): public rates without a key. It holds the funds while it swaps. */
export const EXOLIX_API = 'https://exolix.com/api/v2';
/** Its refusals carry the reason in the body. */
export const EXOLIX_ANSWERED_STATUSES = [422] as const;

interface ExolixName {
  readonly coin: string;
  readonly network: string;
}

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, xmr, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its name for each coin. USDT on Tron exists but its pairs were refused on 2026-12-26: the service has the last word. */
const NAMES: ReadonlyMap<AssetId, ExolixName> = new Map([
  [btc.asset, { coin: 'BTC', network: 'BTC' }],
  [eth.asset, { coin: 'ETH', network: 'ETH' }],
  [sol.asset, { coin: 'SOL', network: 'SOL' }],
  [ltc.asset, { coin: 'LTC', network: 'LTC' }],
  [usdtTron.asset, { coin: 'USDT', network: 'TRX' }],
  [usdcArbitrum.asset, { coin: 'USDC', network: 'ARBITRUM' }],
  [xmr.asset, { coin: 'XMR', network: 'XMR' }],
  [ethArbitrum.asset, { coin: 'ETH', network: 'ARBITRUM' }],
  [usdcEthereum.asset, { coin: 'USDC', network: 'ETH' }],
  [usdcSolana.asset, { coin: 'USDC', network: 'SOL' }],
]);

const Unavailable = z.object({ error: z.string() });
const Answer = z.object({ toAmount: z.number().nonnegative(), message: z.string().nullable() });
const REASONS = [
  [/below the possible min/iu, 'too-small'],
  [/higher the possible max/iu, 'too-large'],
] as const;

export interface ExolixQuotesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Floating rates of Exolix, only to compare: it promises no minimum and gives amounts as JSON numbers,
 * so the last digits of a coin with 18 decimals are not exact.
 */
export class ExolixQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee = false;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: ExolixQuotesOptions) {
    this.id = options.id ?? 'exolix';
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== buy && NAMES.has(sell) && NAMES.has(buy);
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    checkRequest(request);
    const names = pairNames(NAMES, request);
    refuseAppFee(request);
    const params = new URLSearchParams({
      coinFrom: names.sell.coin,
      networkFrom: names.sell.network,
      coinTo: names.buy.coin,
      networkTo: names.buy.network,
      amount: formatUnits({ raw: request.amount, decimals: knownCoin(request.sell).decimals }),
      rateType: 'float',
    });
    const body = await this.#http.json({ url: `${EXOLIX_API}/rate?${params.toString()}` });
    const unavailable = Unavailable.safeParse(body);
    if (unavailable.success) throw refused('Exolix', 'no-route', unavailable.data.error);
    const { toAmount, message } = readAnswer(this.#http.service, Answer, body, 'rate');
    if (message !== null) throw refused('Exolix', reasonOf(message, REASONS), message);
    const expectedBuy = unitsDown(decimalFromNumber(toAmount), knownCoin(request.buy).decimals);
    checkAmounts(this.#http.service, request, request.amount, expectedBuy);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: null,
      appFeeBps: 0,
      seconds: null,
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
    };
  }
}
