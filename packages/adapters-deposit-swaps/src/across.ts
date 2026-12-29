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

/** Across (ADR 0063): a bridge between EVM networks, free and without a key; it swaps on the way when needed. */
export const ACROSS_API = 'https://app.across.to/api';
/** Its refusals carry the reason in the body. */
export const ACROSS_ANSWERED_STATUSES = [400, 404] as const;

const NATIVE = '0x0000000000000000000000000000000000000000';
interface AcrossCoin {
  readonly chain: number;
  readonly token: string;
}
const { eth, usdcEthereum, ethArbitrum, usdcArbitrum } = DEPOSIT_SWAP_COINS;
const NAMES: ReadonlyMap<AssetId, AcrossCoin> = new Map([
  [eth.asset, { chain: 1, token: NATIVE }],
  [usdcEthereum.asset, { chain: 1, token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' }],
  [ethArbitrum.asset, { chain: 42_161, token: NATIVE }],
  [usdcArbitrum.asset, { chain: 42_161, token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831' }],
]);
/** Gas of its transaction, rounded up: a plain deposit, or a swap first (625,376 on 2026-12-29). */
const DEPOSIT_GAS = 250_000n;
const SWAP_AND_DEPOSIT_GAS = 700_000n;
const BPS = 10_000;

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ type: z.string(), code: z.string().optional(), message: z.string() });
const Answer = z.object({
  steps: z.object({ originSwap: z.object({}).optional() }),
  inputAmount: Integer,
  expectedOutputAmount: Integer,
  minOutputAmount: Integer,
  expectedFillTime: z.number().nonnegative(),
});
const REASONS = [
  [/AMOUNT_TOO_LOW|too low/iu, 'too-small'],
  [/AMOUNT_TOO_HIGH|too high|exceeds|insufficient liquidity/iu, 'too-large'],
  [/ROUTE_NOT_ENABLED|SWAP_QUOTE_UNAVAILABLE|no (?:quote|route)/iu, 'no-route'],
] as const;

export interface AcrossRoutesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/** The price only: the call it also returns is not read here, building one is a job of its own (S-3d). */
export class AcrossRoutes implements CrossChainRoutes {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: AcrossRoutesOptions) {
    this.id = options.id ?? 'across';
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return crosses(NAMES, sell, buy);
  }

  async quote(request: CrossChainRequest): Promise<CrossChainQuote> {
    const names = crossingNames(NAMES, request);
    const params = new URLSearchParams({
      tradeType: 'exactInput',
      amount: request.amount.toString(),
      inputToken: names.sell.token,
      originChainId: String(names.sell.chain),
      outputToken: names.buy.token,
      destinationChainId: String(names.buy.chain),
      depositor: request.sender,
      recipient: request.recipient,
      slippage: String(request.slippageBps / BPS),
      // The address holds nothing yet: a trial run of the transaction would always fail.
      skipOriginTxEstimation: 'true',
    });
    const body = await this.#http.json({ url: `${ACROSS_API}/swap/approval?${params.toString()}` });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { code = '', message } = refusal.data;
      throw refused('Across', reasonOf(`${code} ${message}`, REASONS), message);
    }
    const answer = readAnswer(this.#http.service, Answer, body, 'quote');
    const expectedBuy = BigInt(answer.expectedOutputAmount);
    checkAmounts(this.#http.service, request, BigInt(answer.inputAmount), expectedBuy);
    return {
      expectedBuy,
      minBuy: BigInt(answer.minOutputAmount),
      seconds: Math.round(answer.expectedFillTime),
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
      gas: answer.steps.originSwap === undefined ? DEPOSIT_GAS : SWAP_AND_DEPOSIT_GAS,
      extraNative: 0n,
    };
  }
}
