import {
  DEPOSIT_SWAP_COINS,
  type AssetId,
  type CrossChainQuote,
  type CrossChainRequest,
  type CrossChainRoutes,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { checkAmounts, crosses, crossingNames, QUOTE_LIFETIME_MS, readAnswer, reasonOf, refused } from './shared.ts';

/** Mayan (ADR 0063): swaps between Ethereum, Arbitrum and Solana, free and without a key. */
export const MAYAN_API = 'https://price-api.mayan.finance/v3';
/** Its refusals carry the reason in the body. */
export const MAYAN_ANSWERED_STATUSES = [400, 404, 406] as const;
/** What its own library sends (@mayanfinance/swap-sdk 13): without a recent version it does not answer. */
const SDK = {
  sdkVersion: '13_0_0',
  solanaProgram: 'FC4eXxkyrMPTjiYUpp4EAnkmwMbQyZ6NDCh1kfLn6vsf',
  forwarderAddress: '0x337685fdaB40D39bd02028545a4FfA7D287cC3E2',
} as const;

const NATIVE = '0x0000000000000000000000000000000000000000';
interface MayanCoin {
  readonly chain: 'ethereum' | 'arbitrum' | 'solana';
  readonly token: string;
}
const { eth, usdcEthereum, ethArbitrum, usdcArbitrum, sol, usdcSolana } = DEPOSIT_SWAP_COINS;
const NAMES: ReadonlyMap<AssetId, MayanCoin> = new Map<AssetId, MayanCoin>([
  [eth.asset, { chain: 'ethereum', token: NATIVE }],
  [usdcEthereum.asset, { chain: 'ethereum', token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }],
  [ethArbitrum.asset, { chain: 'arbitrum', token: NATIVE }],
  [usdcArbitrum.asset, { chain: 'arbitrum', token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }],
  [sol.asset, { chain: 'solana', token: NATIVE }],
  [usdcSolana.asset, { chain: 'solana', token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }],
]);
/** Gas of its transaction on an EVM network, a swap included, rounded up. */
const START_GAS = 500_000n;

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ code: z.union([z.string(), z.number()]), msg: z.string() });
const Quote = z.object({
  effectiveAmountIn64: Integer,
  expectedAmountOutBaseUnits: Integer,
  minAmountOutBaseUnits: Integer,
  etaSeconds: z.number().nonnegative(),
  /** Paid apart, in the first network's coin: such a route is left out, its price would look better than it is. */
  bridgeFee: z.number(),
  /** Lamports its accounts hold on Solana. */
  rentCost: Integer.nullish(),
});
type Quote = z.infer<typeof Quote>;
const Answer = z.object({ quotes: z.array(Quote).nullable() });
const REASONS = [
  [/AMOUNT_TOO_SMALL|too small/iu, 'too-small'],
  [/AMOUNT_TOO_LARGE|too large/iu, 'too-large'],
  [/NOT_FOUND|no (?:quote|route)/iu, 'no-route'],
] as const;

export interface MayanRoutesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

const moreDelivered = (a: Quote, b: Quote): Quote =>
  BigInt(b.expectedAmountOutBaseUnits) > BigInt(a.expectedAmountOutBaseUnits) ? b : a;

/** The price only: the transaction is made by its library, a job of its own (S-3d). */
export class MayanRoutes implements CrossChainRoutes {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: MayanRoutesOptions) {
    this.id = options.id ?? 'mayan';
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return crosses(NAMES, sell, buy);
  }

  async quote(request: CrossChainRequest): Promise<CrossChainQuote> {
    const names = crossingNames(NAMES, request);
    const params = new URLSearchParams({
      amountIn64: request.amount.toString(),
      fromToken: names.sell.token,
      fromChain: names.sell.chain,
      toToken: names.buy.token,
      toChain: names.buy.chain,
      slippageBps: String(request.slippageBps),
      referrerBps: '0',
      swift: 'true',
      mctp: 'true',
      fastMctp: 'true',
      wormhole: 'true',
      onlyDirect: 'false',
      ...SDK,
    });
    const body = await this.#http.json({ url: `${MAYAN_API}/quote?${params.toString()}` });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { code, msg } = refusal.data;
      throw refused('Mayan', reasonOf(`${code} ${msg}`, REASONS), msg);
    }
    const quotes = readAnswer(this.#http.service, Answer, body, 'quote').quotes ?? [];
    const [first, ...others] = quotes.filter((quote) => quote.bridgeFee === 0);
    if (first === undefined) throw refused('Mayan', 'no-route', 'no route for this pair');
    const best = others.reduce(moreDelivered, first);
    const expectedBuy = BigInt(best.expectedAmountOutBaseUnits);
    checkAmounts(this.#http.service, request, BigInt(best.effectiveAmountIn64), expectedBuy);
    const fromSolana = names.sell.chain === 'solana';
    return {
      expectedBuy,
      minBuy: BigInt(best.minAmountOutBaseUnits),
      seconds: Math.round(best.etaSeconds),
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
      gas: fromSolana ? 0n : START_GAS,
      extraNative: fromSolana ? BigInt(best.rentCost ?? '0') : 0n,
    };
  }
}
