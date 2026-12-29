import {
  SwapRefusedError,
  type BuiltSwap,
  type ChainId,
  type SwapQuote,
  type SwapRequest,
  type SwapRouteProvider,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { decodeFunctionData, parseAbi, type Hex } from 'viem';
import { z } from 'zod';
import {
  checkRequest,
  evmChainNumber,
  evmToken,
  feeInBuy,
  minimumOf,
  NATIVE_PLACEHOLDER,
  QUOTE_LIFETIME_MS,
  readAnswer,
} from './assets.ts';

/** KyberSwap's aggregator API (ADR 0042): free, no key, about 3 requests a second with a client id. */
export const KYBERSWAP_API = 'https://aggregator-api.kyberswap.com';
/** MetaAggregationRouterV2: the same address on every chain below (checked 2026-12-16). */
export const KYBERSWAP_ROUTER = '0x6131b5fae19ea4f9d964eac0408e4408b66337b5';
/** EVM chains of the catalog KyberSwap serves, with its own name for each (active on 2026-12-16). */
export const KYBERSWAP_CHAINS: ReadonlyMap<number, string> = new Map([
  [1, 'ethereum'],
  [10, 'optimism'],
  [56, 'bsc'],
  [130, 'unichain'],
  [137, 'polygon'],
  [146, 'sonic'],
  [999, 'hyperevm'],
  [8453, 'base'],
  [42_161, 'arbitrum'],
  [43_114, 'avalanche'],
  [59_144, 'linea'],
  [80_094, 'berachain'],
]);
/** Its answers with HTTP 400 carry the reason in the body. */
export const KYBERSWAP_ANSWERED_STATUSES = [400] as const;
/** The route's own deadline: far beyond what the engine waits before quoting again. */
const DEADLINE_SECONDS = 20 * 60;

const KYBER_ABI = parseAbi([
  'struct SwapDescriptionV2 { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }',
  'struct SwapExecutionParams { address callTarget; address approveTarget; bytes targetData; SwapDescriptionV2 desc; bytes clientData; }',
  'function swap(SwapExecutionParams execution) payable returns (uint256, uint256)',
  'function swapSimpleMode(address caller, SwapDescriptionV2 desc, bytes executorData, bytes clientData) returns (uint256, uint256)',
]);

const Integer = z.string().regex(/^\d+$/u);
const Answer = z.object({ code: z.number().int(), message: z.string().optional() });
const RouteSummary = z
  .object({ amountIn: Integer, amountOut: Integer, gasUsd: z.string().optional(), amountOutUsd: z.string().optional() })
  .loose();
const RouteAnswer = z.object({
  code: z.literal(0),
  data: z.object({ routeSummary: RouteSummary, routerAddress: z.string() }),
});
const BuildAnswer = z.object({
  code: z.literal(0),
  data: z.object({
    amountIn: Integer,
    data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})+$/u),
    routerAddress: z.string(),
    transactionValue: Integer,
  }),
});

export interface KyberSwapRoutesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  /** Sent as `x-client-id` and as the route's source: a name, not a secret. */
  readonly clientId: string;
  readonly clock?: Clock | undefined;
}

/** What the calldata pays out and to whom, read back from the built call. */
interface Description {
  srcToken: string;
  dstToken: string;
  dstReceiver: string;
  amount: bigint;
  minReturnAmount: bigint;
  feeReceivers: readonly string[];
}

function describeCall(service: string, data: string): Description {
  try {
    const { functionName, args } = decodeFunctionData({ abi: KYBER_ABI, data: data as Hex });
    return functionName === 'swap' ? args[0].desc : args[1];
  } catch (error) {
    throw new ProviderError(service, 'invalid-response', 'unreadable swap call', { cause: error });
  }
}

/**
 * Swap routes through KyberSwap on EVM chains: `GET routes` quotes, `POST route/build` makes the
 * router call for the wallet. The call is read back before it leaves the adapter (tokens, amount,
 * receiver, no fee): the signer reads it again on its own.
 */
export class KyberSwapRoutes implements SwapRouteProvider {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #clientId: string;
  readonly #clock: Clock;

  constructor(options: KyberSwapRoutesOptions) {
    this.id = options.id ?? 'kyberswap';
    this.#http = options.http;
    this.#clientId = options.clientId;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    const id = evmChainNumber(chain);
    return id !== undefined && KYBERSWAP_CHAINS.has(id);
  }

  #slug(chain: ChainId): string {
    const id = evmChainNumber(chain);
    const slug = id === undefined ? undefined : KYBERSWAP_CHAINS.get(id);
    if (slug === undefined) throw new SwapRefusedError('unsupported', 'KyberSwap does not serve this chain');
    return slug;
  }

  /** A refusal in the body (HTTP 400, or a non-zero code) is the answer for this pair, not an outage. */
  #refusal(body: unknown): void {
    const answer = Answer.safeParse(body);
    if (answer.success && answer.data.code !== 0) {
      throw new SwapRefusedError('no-route', `KyberSwap found no route: ${answer.data.message ?? answer.data.code}`);
    }
  }

  #router(address: string): string {
    const router = address.toLowerCase();
    if (router !== KYBERSWAP_ROUTER) throw new ProviderError(this.#http.service, 'invalid-response', 'unknown router');
    return router;
  }

  async quote(request: SwapRequest): Promise<SwapQuote> {
    const slug = this.#slug(request.chain);
    checkRequest(request);
    const params = new URLSearchParams({
      tokenIn: evmToken(request.chain, request.sell),
      tokenOut: evmToken(request.chain, request.buy),
      amountIn: request.amount.toString(),
    });
    const body = await this.#http.json({
      url: `${KYBERSWAP_API}/${slug}/api/v1/routes?${params.toString()}`,
      headers: { 'x-client-id': this.#clientId },
    });
    this.#refusal(body);
    const { data } = readAnswer(this.#http.service, RouteAnswer, body, 'routes');
    const summary = data.routeSummary;
    if (BigInt(summary.amountIn) !== request.amount) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'route for another amount');
    }
    const expectedBuy = BigInt(summary.amountOut);
    if (expectedBuy === 0n) throw new SwapRefusedError('no-route', 'KyberSwap found no route that gives anything');
    return {
      provider: this.id,
      chain: request.chain,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: minimumOf(expectedBuy, request.slippageBps),
      networkFeeInBuy: feeInBuy(expectedBuy, summary.amountOutUsd, summary.gasUsd),
      router: this.#router(data.routerAddress),
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
      raw: summary,
    };
  }

  async build(request: SwapRequest, quote: SwapQuote): Promise<BuiltSwap> {
    const slug = this.#slug(request.chain);
    const wallet = request.wallet.toLowerCase();
    const recipient = request.recipient?.toLowerCase() ?? wallet;
    const body = await this.#http.json({
      url: `${KYBERSWAP_API}/${slug}/api/v1/route/build`,
      method: 'POST',
      headers: { 'x-client-id': this.#clientId },
      body: {
        routeSummary: quote.raw,
        sender: wallet,
        recipient,
        slippageTolerance: request.slippageBps,
        deadline: Math.floor(this.#clock.now() / 1000) + DEADLINE_SECONDS,
        enableGasEstimation: false,
        source: this.#clientId,
      },
    });
    this.#refusal(body);
    const { data } = readAnswer(this.#http.service, BuildAnswer, body, 'route build');
    const router = this.#router(data.routerAddress);
    const sell = evmToken(request.chain, request.sell);
    const call = describeCall(this.#http.service, data.data);
    const value = BigInt(data.transactionValue);
    const fits =
      call.srcToken.toLowerCase() === sell &&
      call.dstToken.toLowerCase() === evmToken(request.chain, request.buy) &&
      call.dstReceiver.toLowerCase() === recipient &&
      call.amount === request.amount &&
      BigInt(data.amountIn) === request.amount &&
      call.feeReceivers.length === 0 &&
      value === (sell === NATIVE_PLACEHOLDER ? request.amount : 0n) &&
      call.minReturnAmount > 0n;
    if (!fits) throw new ProviderError(this.#http.service, 'invalid-response', 'the built call is not the swap asked');
    return {
      provider: this.id,
      chain: request.chain,
      router,
      sellAmount: request.amount,
      minBuy: call.minReturnAmount,
      approval: sell === NATIVE_PLACEHOLDER ? null : { token: sell, spender: router, amount: request.amount },
      call: { family: 'eip155', to: router, data: data.data.toLowerCase(), value },
      expiresAt: quote.expiresAt,
    };
  }
}
