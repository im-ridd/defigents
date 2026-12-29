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

/** Velora's API (ex ParaSwap, ADR 0042): free, no key, about one request a second. */
export const VELORA_API = 'https://api.paraswap.io';
/** Augustus v6.2: the same address on every chain below, and its own spender (checked 2026-12-16). */
export const VELORA_ROUTER = '0x6a000f20005980200259b80c5102003040001068';
/** EVM chains of the catalog Velora serves with Augustus v6.2 (Sonic is listed but refused). */
export const VELORA_CHAINS: ReadonlySet<number> = new Set([1, 10, 56, 130, 137, 999, 8453, 42_161, 43_114]);
/** Its answers with HTTP 400 carry the reason in the body. */
export const VELORA_ANSWERED_STATUSES = [400] as const;
/**
 * The partner name sent with every request. Without one Velora names the request `anon` and keeps a
 * fee of 0.01%; with a name of our own and no fee address, it keeps none.
 */
const PARTNER = 'defigents';
/** The only router function the signer decodes: one exact input, one least output, one beneficiary. */
const METHOD = 'swapExactAmountIn';
/** Partner address (top 160 bits) and fee (low 14 bits) of `partnerAndFee`: both must be empty. */
const PARTNER_SHIFT = 96n;
const FEE_MASK = 0x3fffn;

const VELORA_ABI = parseAbi([
  'struct GenericData { address srcToken; address destToken; uint256 fromAmount; uint256 toAmount; uint256 quotedAmount; bytes32 metadata; address beneficiary; }',
  'function swapExactAmountIn(address executor, GenericData swapData, uint256 partnerAndFee, bytes permit, bytes executorData) payable returns (uint256, uint256, uint256)',
]);

const Integer = z.string().regex(/^\d+$/u);
const Refusal = z.object({ error: z.string() });
const PriceRoute = z
  .object({
    srcAmount: Integer,
    destAmount: Integer,
    srcDecimals: z.number().int(),
    destDecimals: z.number().int(),
    contractAddress: z.string(),
    contractMethod: z.string(),
    gasCostUSD: z.string().optional(),
    destUSD: z.string().optional(),
  })
  .loose();
const PricesAnswer = z.object({ priceRoute: PriceRoute });
const TransactionAnswer = z.object({
  to: z.string(),
  value: Integer,
  data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})+$/u),
});

export interface VeloraRoutesOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Swap routes through Velora on EVM chains: `GET prices` quotes, `POST transactions` makes the call
 * for the wallet, held to `swapExactAmountIn`. The call is read back before it leaves the adapter.
 */
export class VeloraRoutes implements SwapRouteProvider {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: VeloraRoutesOptions) {
    this.id = options.id ?? 'velora';
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    const id = evmChainNumber(chain);
    return id !== undefined && VELORA_CHAINS.has(id);
  }

  #network(chain: ChainId): number {
    const id = evmChainNumber(chain);
    if (id === undefined || !VELORA_CHAINS.has(id)) {
      throw new SwapRefusedError('unsupported', 'Velora does not serve this chain');
    }
    return id;
  }

  #refusal(body: unknown): void {
    const refusal = Refusal.safeParse(body);
    if (refusal.success) throw new SwapRefusedError('no-route', `Velora found no route: ${refusal.data.error}`);
  }

  async quote(request: SwapRequest): Promise<SwapQuote> {
    const network = this.#network(request.chain);
    checkRequest(request);
    const params = new URLSearchParams({
      srcToken: evmToken(request.chain, request.sell),
      destToken: evmToken(request.chain, request.buy),
      amount: request.amount.toString(),
      side: 'SELL',
      network: String(network),
      version: '6.2',
      partner: PARTNER,
      includeContractMethods: METHOD,
    });
    const body = await this.#http.json({ url: `${VELORA_API}/prices?${params.toString()}` });
    this.#refusal(body);
    const route = readAnswer(this.#http.service, PricesAnswer, body, 'prices').priceRoute;
    const fits =
      BigInt(route.srcAmount) === request.amount &&
      route.contractMethod === METHOD &&
      route.contractAddress.toLowerCase() === VELORA_ROUTER;
    if (!fits) throw new ProviderError(this.#http.service, 'invalid-response', 'a route for something else');
    const expectedBuy = BigInt(route.destAmount);
    if (expectedBuy === 0n) throw new SwapRefusedError('no-route', 'Velora found no route that gives anything');
    return {
      provider: this.id,
      chain: request.chain,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy,
      minBuy: minimumOf(expectedBuy, request.slippageBps),
      networkFeeInBuy: feeInBuy(expectedBuy, route.destUSD, route.gasCostUSD),
      router: VELORA_ROUTER,
      expiresAt: new Date(this.#clock.now() + QUOTE_LIFETIME_MS),
      raw: route,
    };
  }

  async build(request: SwapRequest, quote: SwapQuote): Promise<BuiltSwap> {
    const network = this.#network(request.chain);
    const route = readAnswer(this.#http.service, PriceRoute, quote.raw, 'kept route');
    const wallet = request.wallet.toLowerCase();
    const receiver = request.recipient?.toLowerCase() ?? wallet;
    const sell = evmToken(request.chain, request.sell);
    const buy = evmToken(request.chain, request.buy);
    const body = await this.#http.json({
      url: `${VELORA_API}/transactions/${network}?ignoreChecks=true&ignoreGasEstimate=true`,
      method: 'POST',
      body: {
        srcToken: sell,
        srcDecimals: route.srcDecimals,
        destToken: buy,
        destDecimals: route.destDecimals,
        srcAmount: request.amount.toString(),
        slippage: request.slippageBps,
        priceRoute: quote.raw,
        userAddress: wallet,
        receiver,
        partner: PARTNER,
      },
    });
    this.#refusal(body);
    const answer = readAnswer(this.#http.service, TransactionAnswer, body, 'transaction');
    const value = BigInt(answer.value);
    const minBuy = this.#checkCall(answer.data, { sell, buy, receiver, amount: request.amount });
    const fits =
      answer.to.toLowerCase() === VELORA_ROUTER && value === (sell === NATIVE_PLACEHOLDER ? request.amount : 0n);
    if (!fits) throw new ProviderError(this.#http.service, 'invalid-response', 'the built call is not the swap asked');
    return {
      provider: this.id,
      chain: request.chain,
      router: VELORA_ROUTER,
      sellAmount: request.amount,
      minBuy,
      approval: sell === NATIVE_PLACEHOLDER ? null : { token: sell, spender: VELORA_ROUTER, amount: request.amount },
      call: { family: 'eip155', to: VELORA_ROUTER, data: answer.data.toLowerCase(), value },
      expiresAt: quote.expiresAt,
    };
  }

  /** The least output of the call, once it is known to swap exactly what was asked for the wallet. */
  #checkCall(data: string, asked: { sell: string; buy: string; receiver: string; amount: bigint }): bigint {
    let decoded;
    try {
      decoded = decodeFunctionData({ abi: VELORA_ABI, data: data as Hex });
    } catch (error) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'unreadable swap call', { cause: error });
    }
    const [, swap, partnerAndFee, permit] = decoded.args;
    const fits =
      swap.srcToken.toLowerCase() === asked.sell &&
      swap.destToken.toLowerCase() === asked.buy &&
      swap.beneficiary.toLowerCase() === asked.receiver &&
      swap.fromAmount === asked.amount &&
      swap.toAmount > 0n &&
      partnerAndFee >> PARTNER_SHIFT === 0n &&
      (partnerAndFee & FEE_MASK) === 0n &&
      permit === '0x';
    if (!fits) throw new ProviderError(this.#http.service, 'invalid-response', 'the built call is not the swap asked');
    return swap.toAmount;
  }
}
