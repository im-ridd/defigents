import {
  DEPOSIT_SWAP_COINS,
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
  lessBps,
  minimumUnits,
  pairNames,
  QUOTE_LIFETIME_MS,
  readAnswer,
  reasonOf,
  refused,
} from './shared.ts';

/** Chainflip's public quote service (ADR 0056): no key. Opening a deposit channel will need a broker account. */
export const CHAINFLIP_API = 'https://chainflip-swap.chainflip.io';
/** Its refusals carry the reason in the body. */
export const CHAINFLIP_ANSWERED_STATUSES = [400] as const;

interface ChainflipName {
  readonly chain: string;
  readonly asset: string;
}

const { btc, eth, sol, usdtTron, usdcArbitrum, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** Its name for each coin, tried on 2026-12-26. No Litecoin, no Monero. */
const NAMES: ReadonlyMap<AssetId, ChainflipName> = new Map([
  [btc.asset, { chain: 'Bitcoin', asset: 'BTC' }],
  [eth.asset, { chain: 'Ethereum', asset: 'ETH' }],
  [sol.asset, { chain: 'Solana', asset: 'SOL' }],
  [usdtTron.asset, { chain: 'Tron', asset: 'USDT' }],
  [usdcArbitrum.asset, { chain: 'Arbitrum', asset: 'USDC' }],
  [ethArbitrum.asset, { chain: 'Arbitrum', asset: 'ETH' }],
  [usdcEthereum.asset, { chain: 'Ethereum', asset: 'USDC' }],
  [usdcSolana.asset, { chain: 'Solana', asset: 'USDC' }],
]);

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ message: z.string() });
const Quote = z.object({
  depositAmount: Integer,
  egressAmount: Integer,
  recommendedSlippageTolerancePercent: z.number().min(0).max(50),
  estimatedDurationSeconds: z.number().nonnegative(),
});
/** One offer at least. */
const Answer = z.tuple([Quote], Quote);
type Quote = z.infer<typeof Quote>;

const REASONS = [
  [/below minimum|too low|insufficient ingress/iu, 'too-small'],
  [/insufficient liquidity|above maximum/iu, 'too-large'],
] as const;
/** "expected amount is below minimum swap amount (40000)": in base units of the coin sent. */
const MINIMUM_UNITS = /below minimum swap amount \((\d{1,78})\)/iu;

export interface ChainflipQuotesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Quotes of Chainflip. It may offer the swap in one go or in slices: the one that delivers more is kept.
 * The minimum is the one a channel would be opened with, at the tolerance Chainflip recommends for the pair.
 */
export class ChainflipQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee = true;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: ChainflipQuotesOptions) {
    this.id = options.id ?? 'chainflip';
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== buy && NAMES.has(sell) && NAMES.has(buy);
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    checkRequest(request);
    const names = pairNames(NAMES, request);
    const params = new URLSearchParams({
      srcChain: names.sell.chain,
      srcAsset: names.sell.asset,
      destChain: names.buy.chain,
      destAsset: names.buy.asset,
      amount: request.amount.toString(),
      brokerCommissionBps: String(request.appFeeBps),
      isVaultSwap: 'false',
    });
    const body = await this.#http.json({ url: `${CHAINFLIP_API}/v2/quote?${params.toString()}` });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { message } = refusal.data;
      throw refused('Chainflip', reasonOf(message, REASONS), message, minimumUnits(message, MINIMUM_UNITS));
    }
    const [first, ...others] = readAnswer(this.#http.service, Answer, body, 'quote');
    const best = others.reduce(moreDelivered, first);
    const expectedBuy = BigInt(best.egressAmount);
    checkAmounts(this.#http.service, request, BigInt(best.depositAmount), expectedBuy);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: lessBps(expectedBuy, Math.ceil(best.recommendedSlippageTolerancePercent * 100)),
      appFeeBps: request.appFeeBps,
      seconds: Math.round(best.estimatedDurationSeconds),
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
    };
  }
}

function moreDelivered(a: Quote, b: Quote): Quote {
  return BigInt(b.egressAmount) > BigInt(a.egressAmount) ? b : a;
}
