import {
  type DepositSwapRefusedError,
  type AssetId,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { QUOTE_FEE_ACCOUNTS } from './public-addresses.ts';
import { checkRequest, lessBps, QUOTE_LIFETIME_MS, readAnswer, reasonOf, refused } from './shared.ts';
import {
  fromThorchain,
  referenceStep,
  THORCHAIN_COINS,
  thorchainPair,
  thorchainSells,
  toThorchain,
  type ThorchainCoin,
} from './thorchain-assets.ts';

/** A public node of THORChain (ADR 0068): reading needs no key. */
export const THORCHAIN_NODE = 'https://gateway.liquify.com/chain/thorchain_api/thorchain';
/** Its refusals carry the reason in the body. */
export const THORCHAIN_ANSWERED_STATUSES = [400] as const;

/** How far the price may move before it refunds instead of delivering: 1%. */
const SLIPPAGE_BPS = 100;
/** An amount goes down to end with its reference: by a fortieth at most, 2.5%. */
const MIN_STEPS = 40n;
/** Above either it would move its own price a lot, or stay hours in its hands. */
const MAX_PRICE_IMPACT_BPS = 500;
const MAX_SECONDS = 2 * 3600;
/** The most an app may take: 10%, of which it leaves us 8.8%. */
const MAX_FEE_BPS = 1000;
/** Its estimate has only what it waits for: its nodes still have to see the deposit, sign and send. */
const SEEING_AND_SENDING_SECONDS = 60;
/** One part after the other, in as many as it finds right. */
const STREAMING = '1/0';

const Integer = z.string().regex(/^\d{1,40}$/u);
export const ThorchainRefusal = z.object({ code: z.number(), message: z.string() });
const Quote = z.object({
  inbound_address: z.string().min(1).max(120),
  expected_amount_out: Integer,
  recommended_min_amount_in: Integer,
  fees: z.object({ slippage_bps: z.number().nonnegative() }),
  total_swap_seconds: z.number().nonnegative().optional(),
});

const REASONS = [
  [/less than|invariant broken|not enough/iu, 'too-small'],
  [/bad (?:destination|refund) address/iu, 'blocked'],
  [/halt|paus|not available|pool/iu, 'no-route'],
] as const;
const MINIMUM = /recommended_min_amount_in: (\d{1,40})/iu;

/** What the node would do with an amount, in its own units. */
export interface ThorchainOffer {
  readonly inboundAddress: string;
  readonly expected: bigint;
  /** The least it takes now. */
  readonly minimum: bigint;
  readonly seconds: number;
}

/** The least to ask for: what it takes, also once the amount went down to end with its reference. */
function leastOf(coin: ThorchainCoin, nodeMinimum: bigint): bigint {
  const step = referenceStep(coin);
  const [lowered, steps] = [nodeMinimum + step, MIN_STEPS * step];
  return lowered > steps ? lowered : steps;
}

function tooSmall(coin: ThorchainCoin, nodeMinimum: bigint, words: string): DepositSwapRefusedError {
  const units = fromThorchain(leastOf(coin, nodeMinimum), coin.decimals);
  return refused('THORChain', 'too-small', words, { units });
}

/** Refuses what would be too little once it ends with its reference, or would have to go down too much for it. */
export function checkThorchainAmount(coin: ThorchainCoin, most: bigint, nodeMinimum: bigint): void {
  if (most < leastOf(coin, nodeMinimum)) throw tooSmall(coin, nodeMinimum, 'too little to name the swap with');
}

/** Its address, or the message of a swap, takes no prefix: a colon in it would end the address. */
export const thorchainAddress = (address: string): string => address.replace(/^bitcoincash:/iu, '');

/** The least that arrives when the price still holds. */
export const thorchainLimit = (expected: bigint): bigint => lessBps(expected, SLIPPAGE_BPS);

/** Our fee: THORChain pays it in RUNE to an account of its own network, while it swaps. */
export interface ThorchainFee {
  readonly to: string;
  readonly bps: number;
}

/** What is asked as our fee, paid to the account of the request, or to `placeholder` for a price alone. */
export function thorchainFee(
  { appFeeBps: bps, feeTo }: DepositSwapRequest,
  placeholder?: string,
): ThorchainFee | undefined {
  if (bps === 0) return undefined;
  if (bps > MAX_FEE_BPS) throw refused('THORChain', 'fee-too-high', 'an app may take 10% at most');
  const to = feeTo ?? placeholder;
  if (to === undefined) throw refused('THORChain', 'unsupported', 'no account to collect our fee');
  return { to, bps };
}

/** What the swap is told on THORChain: who receives, who is refunded, the least that must arrive and our fee. */
export function thorchainMemo(
  request: DepositSwapRequest,
  { buy, limit, fee }: { readonly buy: ThorchainCoin; readonly limit: bigint; readonly fee: ThorchainFee | undefined },
): string {
  const [to, back] = [request.recipient, request.refundTo].map(thorchainAddress) as [string, string];
  const swap = `=:${buy.name}:${to}/${back}:${limit.toString()}/${STREAMING}`;
  return fee === undefined ? swap : `${swap}:${fee.to}:${String(fee.bps)}`;
}

/** What the node is asked about, besides the amount. */
export interface ThorchainSwapAsked {
  readonly sell: ThorchainCoin;
  readonly buy: ThorchainCoin;
  readonly recipient: string;
  readonly fee: ThorchainFee | undefined;
}

/** What a price and an opening share: the question to the node and its refusals. */
export class ThorchainNode {
  readonly #http: HttpClient;

  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Offers for `amount`, in its units. The refund address is not told: where messages are short it refuses the pair. */
  async offer({ sell, buy, recipient, fee }: ThorchainSwapAsked, amount: bigint): Promise<ThorchainOffer> {
    const query = new URLSearchParams({
      from_asset: sell.name,
      to_asset: buy.name,
      amount: amount.toString(),
      destination: thorchainAddress(recipient),
      liquidity_tolerance_bps: String(SLIPPAGE_BPS),
      streaming_interval: '1',
      ...(fee !== undefined && { affiliate: fee.to, affiliate_bps: String(fee.bps) }),
    });
    const body = await this.#http.json({ url: `${THORCHAIN_NODE}/quote/swap?${query.toString()}` });
    const refusal = ThorchainRefusal.safeParse(body);
    if (refusal.success) {
      const { message } = refusal.data;
      const reason = reasonOf(message, REASONS);
      if (reason === 'too-small') throw tooSmall(sell, BigInt(MINIMUM.exec(message)?.[1] ?? 0), message);
      throw refused('THORChain', reason, message);
    }
    const quote = readAnswer(this.#http.service, Quote, body, 'quote');
    const seconds = quote.total_swap_seconds ?? 0;
    if (quote.fees.slippage_bps > MAX_PRICE_IMPACT_BPS || seconds > MAX_SECONDS) {
      throw refused('THORChain', 'too-large', 'the amount would move its price, or take hours');
    }
    const expected = BigInt(quote.expected_amount_out);
    if (expected <= 0n) throw refused('THORChain', 'too-small', 'nothing would arrive');
    return {
      inboundAddress: quote.inbound_address,
      expected,
      minimum: BigInt(quote.recommended_min_amount_in),
      seconds: Math.ceil(seconds) + SEEING_AND_SENDING_SECONDS,
    };
  }
}

export interface ThorchainOptions {
  readonly id?: string;
  /** Of the node. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/** What was asked, in THORChain's units, once it is known to be enough to name the swap by its amount. */
export function thorchainRequest(request: DepositSwapRequest): {
  readonly sell: ThorchainCoin;
  readonly buy: ThorchainCoin;
  readonly most: bigint;
  /** The least that could be left of it, once it ends with its reference. */
  readonly least: bigint;
} {
  checkRequest(request);
  const pair = thorchainPair(request.sell, request.buy);
  const most = toThorchain(request.amount, pair.sell.decimals);
  return { ...pair, most, least: most - referenceStep(pair.sell) };
}

/** Prices of THORChain (ADR 0068): native coins for native coins, without who holds them in between. */
export class ThorchainQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee = true;
  readonly #node: ThorchainNode;
  readonly #clock: Clock;

  constructor(options: ThorchainOptions) {
    this.id = options.id ?? 'thorchain';
    this.#node = new ThorchainNode(options.http);
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== buy && thorchainSells(sell) && THORCHAIN_COINS.has(buy);
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    const { sell, buy, most, least } = thorchainRequest(request);
    const { recipient, appFeeBps } = request;
    const fee = thorchainFee(request, QUOTE_FEE_ACCOUNTS.thorchain);
    const now = this.#clock.now();
    const { expected, minimum, seconds } = await this.#node.offer({ sell, buy, recipient, fee }, most);
    checkThorchainAmount(sell, most, minimum);
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy: fromThorchain(expected, buy.decimals),
      // Once opened, the amount is a little lower: what it promises then must not be less than this.
      minBuy: fromThorchain(thorchainLimit((expected * least) / most), buy.decimals),
      appFeeBps,
      seconds,
      expiresAt: new Date(now + QUOTE_LIFETIME_MS),
    };
  }
}
