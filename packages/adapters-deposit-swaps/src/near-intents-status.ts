import type {
  DepositSwapFollower,
  DepositSwapProgress,
  DepositSwapStage,
  DepositSwapTrouble,
  FollowedDepositSwap,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { NEAR_INTENTS_API, nearIntentsNames } from './near-intents.ts';
import { positive, readAnswer, type SwapCoinNames } from './shared.ts';

const Integer = z.string().regex(/^\d+$/u).nullish();
const Transactions = z.array(z.object({ hash: z.string().min(1).max(200) }));
const Status = z.object({
  status: z.enum([
    'PENDING_DEPOSIT',
    'KNOWN_DEPOSIT_TX',
    'INCOMPLETE_DEPOSIT',
    'PROCESSING',
    'SUCCESS',
    'REFUNDED',
    'FAILED',
  ]),
  swapDetails: z.object({
    depositedAmount: Integer,
    amountIn: Integer,
    amountOut: Integer,
    refundedAmount: Integer,
    refundReason: z.string().nullish(),
    originChainTxHashes: Transactions,
    destinationChainTxHashes: Transactions,
  }),
  /** The swap the address was made for. */
  quoteResponse: z.object({
    quote: z.object({ depositAddress: z.string() }),
    quoteRequest: z.object({ originAsset: z.string(), destinationAsset: z.string() }),
  }),
});
type Details = z.infer<typeof Status>['swapDetails'];

const STAGES: Readonly<Record<z.infer<typeof Status>['status'], DepositSwapStage>> = {
  PENDING_DEPOSIT: 'waiting',
  KNOWN_DEPOSIT_TX: 'received',
  INCOMPLETE_DEPOSIT: 'incomplete',
  PROCESSING: 'swapping',
  SUCCESS: 'delivered',
  REFUNDED: 'refunded',
  FAILED: 'failed',
};
/** Its reasons are not listed anywhere: `PARTIAL_DEPOSIT` is the one its reference shows. */
const TROUBLES: readonly (readonly [RegExp, DepositSwapTrouble])[] = [
  [/partial|incomplete|amount/iu, 'wrong-amount'],
  [/slippage|price/iu, 'price-moved'],
  [/deadline|expired|late/iu, 'too-late'],
  [/blocked|sanction|compliance|risk/iu, 'blocked'],
];

function troubleOf(stage: DepositSwapStage, { refundReason }: Details): DepositSwapTrouble | null {
  if (stage !== 'refunded' && stage !== 'failed') return null;
  return TROUBLES.find(([pattern]) => pattern.test(refundReason ?? ''))?.[1] ?? 'other';
}

export interface NearIntentsStatusOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly apiKey?: string | undefined;
  /** The coins of its list, besides the ones known here. */
  readonly names?: SwapCoinNames | undefined;
}

/** Where a swap of NEAR Intents stands. Its answer has every transaction of a chain in one list, unlabelled. */
export class NearIntentsStatus implements DepositSwapFollower {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #headers: Readonly<Record<string, string>>;
  readonly #names: ReturnType<typeof nearIntentsNames>;

  constructor(options: NearIntentsStatusOptions) {
    this.id = options.id ?? 'near-intents';
    this.#http = options.http;
    this.#names = nearIntentsNames(options.names);
    this.#headers = options.apiKey === undefined ? {} : { 'x-api-key': options.apiKey };
  }

  async progress(swap: FollowedDepositSwap): Promise<DepositSwapProgress> {
    const { service } = this.#http;
    const query = new URLSearchParams({ depositAddress: swap.depositAddress });
    const body = await this.#http.json({
      url: `${NEAR_INTENTS_API}/v0/status?${query.toString()}`,
      headers: this.#headers,
    });
    const { status, swapDetails, quoteResponse } = readAnswer(service, Status, body, 'swap status');
    const { quote, quoteRequest } = quoteResponse;
    const sameSwap =
      quote.depositAddress === swap.depositAddress &&
      quoteRequest.originAsset === this.#names.get(swap.sell) &&
      quoteRequest.destinationAsset === this.#names.get(swap.buy);
    if (!sameSwap) throw new ProviderError(service, 'invalid-response', 'the status of another swap');
    const stage = STAGES[status];
    const { originChainTxHashes: origin, destinationChainTxHashes: destination } = swapDetails;
    return {
      stage,
      received: positive(swapDetails.depositedAmount) ?? positive(swapDetails.amountIn),
      refunded: positive(swapDetails.refundedAmount),
      // Before the end it is what is planned, not what arrived.
      delivered: stage === 'delivered' ? positive(swapDetails.amountOut) : null,
      // With more than one, a refund may be among them: neither is named rather than the wrong one.
      depositTx: origin.length === 1 ? (origin[0]?.hash ?? null) : null,
      payoutTx: stage === 'delivered' ? (destination.at(-1)?.hash ?? null) : null,
      refundTx: null,
      trouble: troubleOf(stage, swapDetails),
    };
  }
}
