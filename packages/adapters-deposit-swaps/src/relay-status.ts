import {
  WAITING_DEPOSIT_SWAP,
  type DepositSwapFollower,
  type DepositSwapProgress,
  type DepositSwapStage,
  type DepositSwapTrouble,
  type FollowedDepositSwap,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { isRelayCoin, RELAY_API, relayNames, sameText } from './relay.ts';
import { positive, readAnswer, type SwapCoinNames } from './shared.ts';

const Transactions = z.array(z.object({ txHash: z.string().min(1).max(200) })).nullish();
const Money = z.object({
  currency: z.object({ chainId: z.number(), address: z.string() }),
  amount: z.string().regex(/^\d+$/u),
});
const Leg = z.object({ inputCurrency: Money.nullish(), outputCurrency: Money.nullish() }).nullish();
/** One attempt at a deposit: a new price, or a second deposit, makes another. */
const Attempt = z.object({
  id: z.string(),
  status: z.enum(['waiting', 'depositing', 'pending', 'submitted', 'success', 'failure', 'refund']),
  supersededByRequestId: z.string().nullish(),
  createdAt: z.iso.datetime(),
  depositAddress: z.object({ address: z.string(), depositTxHash: z.string().nullish() }).nullish(),
  data: z.object({
    failReason: z.string().nullish(),
    refundFailReason: z.string().nullish(),
    outTxs: Transactions,
    route: z.object({ actual: z.object({ origin: Leg, destination: Leg }).nullish() }).nullish(),
    refundCurrencyData: Money.nullish(),
  }),
});
type Attempt = z.infer<typeof Attempt>;
const Answer = z.object({ requests: z.array(Attempt) });

const STAGES: Readonly<Record<Attempt['status'], DepositSwapStage>> = {
  waiting: 'waiting',
  depositing: 'received',
  pending: 'swapping',
  submitted: 'swapping',
  success: 'delivered',
  // Tried again or refunded: Relay calls neither a failure nor its reason final.
  failure: 'refunding',
  refund: 'refunded',
};
const NO_REASON: ReadonlySet<string> = new Set(['', 'N/A']);
const TROUBLES: ReadonlyMap<string, DepositSwapTrouble> = new Map([
  ['SLIPPAGE', 'price-moved'],
  ['TOO_LITTLE_RECEIVED', 'price-moved'],
  ['SWAP_IMPACT_TOO_HIGH', 'price-moved'],
  ['NO_QUOTES', 'price-moved'],
  ['DEPOSITED_AMOUNT_TOO_LOW_TO_FILL', 'wrong-amount'],
  ['NEGATIVE_NEW_AMOUNT_AFTER_FEES', 'wrong-amount'],
  ['AMOUNT_TOO_LOW_TO_REFUND', 'wrong-amount'],
  ['INCORRECT_DEPOSIT_CURRENCY', 'wrong-coin'],
  ['DEPOSIT_CHAIN_MISMATCH', 'wrong-coin'],
  ['ORIGIN_CURRENCY_MISMATCH', 'wrong-coin'],
  ['TTL_EXPIRED', 'too-late'],
  ['ORDER_EXPIRED', 'too-late'],
  ['PROTOCOL_DEADLINE_EXPIRED', 'too-late'],
  ['DEPOSIT_CONFIRMATION_TIMEOUT', 'too-late'],
  ['BLOCKED_WALLET', 'blocked'],
]);

/** With a reason why it cannot refund, Relay does nothing more by itself. */
const isStuck = ({ status, data }: Attempt): boolean =>
  status === 'failure' && !NO_REASON.has(data.refundFailReason ?? '');

function stageOf(attempt: Attempt): DepositSwapStage {
  // Checked by its services and never refunded: only the owner of the refund address can take it back.
  const blocked = attempt.status === 'failure' && attempt.data.failReason === 'BLOCKED_WALLET';
  return isStuck(attempt) || blocked ? 'failed' : STAGES[attempt.status];
}

function troubleOf(attempt: Attempt): DepositSwapTrouble | null {
  if (attempt.status !== 'failure' && attempt.status !== 'refund') return null;
  const known = TROUBLES.get(attempt.data.failReason ?? '');
  if (known !== undefined) return known;
  return isStuck(attempt) ? 'refund-stuck' : 'other';
}

/**
 * The attempt that answers for the user's deposit: the first one still valid. Later ones are second
 * deposits, which the address, made for one, sends back.
 */
function firstDeposit(attempts: readonly Attempt[], address: string): Attempt | undefined {
  return attempts
    .filter(({ depositAddress }) => !depositAddress || sameText(depositAddress.address, address))
    .filter(({ status, supersededByRequestId }) => !supersededByRequestId && status !== 'waiting')
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
}

export interface RelayStatusOptions {
  readonly id?: string;
  readonly http: HttpClient;
  readonly apiKey: string;
  /** The coins of its list, besides the ones known here. */
  readonly names?: SwapCoinNames | undefined;
}

/** Where a swap of Relay stands. An address without a deposit has no attempt at all. */
export class RelayStatus implements DepositSwapFollower {
  readonly id: string;
  readonly #http: HttpClient;
  readonly #apiKey: string;
  readonly #names: ReturnType<typeof relayNames>;

  constructor(options: RelayStatusOptions) {
    this.id = options.id ?? 'relay';
    this.#http = options.http;
    this.#apiKey = options.apiKey;
    this.#names = relayNames(options.names);
  }

  async progress(swap: FollowedDepositSwap): Promise<DepositSwapProgress> {
    const { service } = this.#http;
    const query = new URLSearchParams({
      depositAddress: swap.depositAddress,
      includePendingRequests: 'true',
      sortBy: 'createdAt',
      sortDirection: 'asc',
    });
    const body = await this.#http.json({
      url: `${RELAY_API}/requests/v3?${query.toString()}`,
      headers: { 'x-api-key': this.#apiKey },
    });
    const { requests } = readAnswer(service, Answer, body, 'swap status');
    const attempt = firstDeposit(requests, swap.depositAddress);
    if (attempt === undefined) return WAITING_DEPOSIT_SWAP;
    const [sell, buy] = [this.#names.get(swap.sell), this.#names.get(swap.buy)];
    if (sell === undefined || buy === undefined) {
      throw new ProviderError(service, 'invalid-response', 'a coin Relay does not have');
    }
    const stage = stageOf(attempt);
    const { route, refundCurrencyData, outTxs } = attempt.data;
    /** The amount, when it is of the coin meant: a refund, or a leg of the route, may be in another. */
    const of = (money: z.infer<typeof Money> | null | undefined, name: typeof sell): bigint | null =>
      money && isRelayCoin(money.currency, name) ? positive(money.amount) : null;
    // A swap on one network has no second leg: what arrives is the output of the first.
    const { origin, destination } = route?.actual ?? {};
    const arrived = destination?.outputCurrency ?? origin?.outputCurrency;
    const paid = outTxs?.[0]?.txHash ?? null;
    return {
      stage,
      received: of(origin?.inputCurrency, sell),
      refunded: stage === 'refunded' ? of(refundCurrencyData, sell) : null,
      delivered: stage === 'delivered' ? of(arrived, buy) : null,
      depositTx: attempt.depositAddress?.depositTxHash ?? null,
      payoutTx: stage === 'delivered' ? paid : null,
      refundTx: stage === 'refunded' ? paid : null,
      trouble: troubleOf(attempt),
    };
  }
}
