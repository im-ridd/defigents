import { type AssetId, type DepositSwapOpener, type DepositSwapRequest, type OpenedDepositSwap } from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { QUOTE_LIFETIME_MS, readAnswer, refused } from './shared.ts';
import {
  amountWithReference,
  fromThorchain,
  inWholeCoins,
  REFERENCE_DIGITS,
  THORCHAIN_COINS,
  thorchainSells,
  type ThorchainCoin,
} from './thorchain-assets.ts';
import {
  checkThorchainAmount,
  THORCHAIN_NODE,
  ThorchainNode,
  ThorchainRefusal,
  thorchainFee,
  thorchainLimit,
  thorchainMemo,
  thorchainRequest,
  type ThorchainOffer,
  type ThorchainOptions,
} from './thorchain.ts';

/** THORChain's own public service that writes the message of a swap on its network, and pays for it: no key. */
export const THORCHAIN_MEMOLESS_API = 'https://api.thorchain.org/memoless/api/v1';
/** A coin it does not take. */
export const THORCHAIN_MEMOLESS_ANSWERED_STATUSES = [400] as const;

/** The address may change every few days: it is shown for less than the other services' one. */
const SEND_WINDOW_MS = 30 * 60_000;
/** The reference must still be ours when the deposit is confirmed: on Bitcoin that can take hours. */
const CONFIRM_WINDOW_MS = 3 * 3_600_000;
/** How many of its smallest units the limit changes by, from one opening to the next: a hundredth of a cent, or little more. */
const TOLD_APART = 100;
const LOOKS = 5;
const BETWEEN_LOOKS_MS = 1000;

const Refusal = z.object({ success: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) });
const Hash = z.string().regex(/^[0-9A-F]{64}$/u);
const Registration = z.object({
  success: z.literal(true),
  asset: z.string(),
  memo: z.string(),
  reference: z.string().regex(new RegExp(`^\\d{${String(REFERENCE_DIGITS)}}$`, 'u')),
  registration_hash: Hash,
});
/** A registration as THORChain itself has it. */
export const ThorchainReference = z.object({
  asset: z.string(),
  memo: z.string(),
  reference: z.string(),
  registration_hash: z.string(),
  used_by_txs: z.array(z.string()).nullish(),
});
/** What THORChain would take an amount for: nothing yet has no message. */
const Recognised = z.object({ reference: z.string(), memo: z.string(), usage_count: z.string() });
const Preflight = z.object({
  success: z.literal(true),
  data: z.object({ inbound_address: z.string(), memo: z.string(), seconds_remaining: z.number() }),
});

type Registered = z.infer<typeof Registration>;
type Place = z.infer<typeof Preflight>['data'];
/** Both may not be there yet. */
const Saved = z.union([ThorchainReference, ThorchainRefusal]);
const Told = z.union([Recognised, ThorchainRefusal]);

/** Whether the reference and the amount are of this registration, and nothing was sent for it. */
function namesOnly(
  { memo, reference, registration_hash }: Registered,
  saved: z.infer<typeof ThorchainReference>,
  told: z.infer<typeof Recognised>,
): boolean {
  return (
    saved.memo === memo &&
    saved.registration_hash === registration_hash &&
    (saved.used_by_txs ?? []).length === 0 &&
    told.memo === memo &&
    told.reference === reference &&
    told.usage_count === '0'
  );
}

export interface ThorchainOpeningOptions extends ThorchainOptions {
  /** Of the service that registers. */
  readonly memoless: HttpClient;
}

/**
 * Opens a swap of THORChain without a message in the deposit (ADR 0068): the message is registered first, and the last
 * figures of the amount tell which one it is. The address is the same for everybody, so nothing is given to the user
 * before THORChain itself recognises that very amount as this very swap.
 */
export class ThorchainSwaps implements DepositSwapOpener {
  readonly id: string;
  readonly #node: ThorchainNode;
  readonly #http: HttpClient;
  readonly #memoless: HttpClient;
  readonly #clock: Clock;

  constructor(options: ThorchainOpeningOptions) {
    this.id = options.id ?? 'thorchain';
    this.#node = new ThorchainNode(options.http);
    this.#http = options.http;
    this.#memoless = options.memoless;
    this.#clock = options.clock ?? systemClock;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return sell !== buy && thorchainSells(sell) && THORCHAIN_COINS.has(buy);
  }

  async open(request: DepositSwapRequest): Promise<OpenedDepositSwap> {
    const { sell, buy, most, least } = thorchainRequest(request);
    const fee = thorchainFee(request);
    const asked = { sell, buy, recipient: request.recipient, fee };
    const now = this.#clock.now();
    const depositBefore = now + SEND_WINDOW_MS;
    // The amount is known only with the reference: the least that must arrive is set for the lowest it can be.
    const lowest = await this.#node.offer(asked, least > 0n ? least : most);
    checkThorchainAmount(sell, most, lowest.minimum);
    // Two swaps with the very same message would share one registration, and the deposit of one would be told of both.
    const limit = thorchainLimit(lowest.expected) - BigInt(now % TOLD_APART);
    const memo = thorchainMemo(request, { buy, limit, fee });
    const registered = await this.#register(sell, memo);
    const exact = amountWithReference(sell, most, registered.reference);
    if (exact === undefined) throw this.#invalid('an amount that cannot name the swap');
    const recognised = await this.#recognised(sell, registered, exact);
    const [offer, preflight] = await Promise.all([
      this.#node.offer(asked, exact),
      this.#preflight(sell, registered.reference, exact),
    ]);
    this.#checkPlace(preflight, { offer, memo, until: depositBefore + CONFIRM_WINDOW_MS, now });
    if (offer.expected < limit) throw this.#invalid('it would deliver less than its own limit');
    return {
      provider: this.id,
      sell: request.sell,
      buy: request.buy,
      sellAmount: fromThorchain(exact, sell.decimals),
      expectedBuy: fromThorchain(offer.expected, buy.decimals),
      minBuy: fromThorchain(limit, buy.decimals),
      appFeeBps: request.appFeeBps,
      seconds: offer.seconds,
      expiresAt: new Date(now + QUOTE_LIFETIME_MS),
      depositAddress: offer.inboundAddress,
      reference: registered.registration_hash,
      proof: JSON.stringify({ registered, recognised, preflight }),
      depositBefore: new Date(depositBefore),
    };
  }

  /** What `look` finds, asked again for a few seconds: who registers and the nodes learn of it one after the other. */
  async #eventually<T>(look: () => Promise<T | undefined>, never: string): Promise<T> {
    for (let looks = 1; looks <= LOOKS; looks += 1) {
      const found = await look();
      if (found !== undefined) return found;
      if (looks < LOOKS) await this.#clock.sleep(BETWEEN_LOOKS_MS);
    }
    throw this.#invalid(never);
  }

  /** Once THORChain takes this very amount for this very swap. */
  #recognised(sell: ThorchainCoin, registered: Registered, exact: bigint): Promise<object> {
    return this.#eventually(async () => {
      const [saved, told] = await Promise.all([
        this.#read(Saved, `memo/${sell.name}/${registered.reference}`),
        this.#read(Told, `memo/check/${sell.name}/${exact.toString()}`),
      ]);
      const isOurs = 'memo' in saved && 'memo' in told && namesOnly(registered, saved, told);
      return isOurs ? { saved, told } : undefined;
    }, 'the amount does not name this swap');
  }

  #invalid(what: string): ProviderError {
    return new ProviderError(this.#http.service, 'invalid-response', what);
  }

  async #read<S extends z.ZodType>(schema: S, path: string): Promise<z.infer<S>> {
    const body = await this.#http.json({ url: `${THORCHAIN_NODE}/${path}` });
    return readAnswer(this.#http.service, schema, body, path.slice(0, path.indexOf('/')));
  }

  #ask(path: string, body: object): Promise<unknown> {
    return this.#memoless.json({ url: `${THORCHAIN_MEMOLESS_API}/${path}`, method: 'POST', body });
  }

  async #register(sell: ThorchainCoin, memo: string): Promise<Registered> {
    const body = await this.#ask('register', { asset: sell.name, memo });
    const refusal = Refusal.safeParse(body);
    if (refusal.success) {
      const { code, message } = refusal.data.error;
      throw refused('THORChain', code === 'UNSUPPORTED_ASSET' ? 'unsupported' : 'rejected', message);
    }
    const registered = readAnswer(this.#memoless.service, Registration, body, 'registration');
    if (registered.memo !== memo || registered.asset !== sell.name) throw this.#invalid('registered another swap');
    return registered;
  }

  /** The address, as who registered tells it: without the picture of it that comes along. */
  #preflight(sell: ThorchainCoin, reference: string, exact: bigint): Promise<Place> {
    const asked = { asset: sell.name, reference, amount: inWholeCoins(sell, exact) };
    return this.#eventually(async () => {
      const body = await this.#ask('preflight', asked);
      if (Refusal.safeParse(body).success) return undefined;
      const { data } = readAnswer(this.#memoless.service, Preflight, body, 'preflight');
      return { inbound_address: data.inbound_address, memo: data.memo, seconds_remaining: data.seconds_remaining };
    }, 'a registration that is not there');
  }

  /** Both must name the same address: a wrong one would take the deposit away. */
  #checkPlace(
    { inbound_address, memo: told, seconds_remaining }: Place,
    agreed: { readonly offer: ThorchainOffer; readonly memo: string; readonly until: number; readonly now: number },
  ): void {
    const { offer, memo, until, now } = agreed;
    if (inbound_address !== offer.inboundAddress || told !== memo) throw this.#invalid('two different addresses');
    if (now + seconds_remaining * 1000 < until) throw this.#invalid('a registration that ends too soon');
  }
}
