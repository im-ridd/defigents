import {
  HYPERLIQUID,
  perpAssetId,
  priceOfReferences,
  priceOfSwap,
  swapReference,
  type AssetId,
  type DecimalString,
} from '@defigents/core';
import type { Mark } from './market.ts';
import type { SwapNetwork } from './swap-network.ts';
import type { StoredSwap, SwapTrigger } from './swap-store.ts';

/**
 * The price an armed swap order watches (Agents 3-9, ADR 0042): the streamed mid of Hyperliquid's
 * perps when both tokens follow one (or are dollar stablecoins), else a quote of the swap itself,
 * read again every 30 seconds. The swap that follows always takes a fresh route inside the
 * mandate: a mid a few basis points off only decides when to try.
 */

export interface ArmedSwap extends StoredSwap {
  readonly trigger: SwapTrigger;
}

export interface SeenPrice {
  readonly price: DecimalString;
  readonly source: 'market' | 'quote';
}

export interface SwapPriceSource {
  /** Undefined when no price is known now (the order waits). */
  observe(swap: ArmedSwap, wallet: string): Promise<SeenPrice | undefined>;
  /** Drops what it keeps for the swaps not in `ids`. */
  keepOnly(ids: ReadonlySet<string>): void;
}

export interface SwapPriceDeps {
  /** The mid of a perp; absent when the engine does not follow Hyperliquid's mainnet. */
  readonly mark?: (market: AssetId) => Mark | null;
  readonly network: Pick<SwapNetwork, 'quote'>;
  readonly now: () => Date;
}

/** A mid older than this says nothing about now: the quote decides instead. */
const MARK_MAX_AGE_MS = 10_000;
/** A quote is asked again at most this often per order (the routes' free limits are low). */
const QUOTE_EVERY_MS = 30_000;
const ONE_DOLLAR = '1' as DecimalString;

export class SwapPrices implements SwapPriceSource {
  readonly #deps: SwapPriceDeps;
  readonly #quoted = new Map<string, { readonly at: number; readonly seen: SeenPrice | undefined }>();

  constructor(deps: SwapPriceDeps) {
    this.#deps = deps;
  }

  async observe(swap: ArmedSwap, wallet: string): Promise<SeenPrice | undefined> {
    return this.#fromMarkets(swap) ?? (await this.#fromQuote(swap, wallet));
  }

  keepOnly(ids: ReadonlySet<string>): void {
    for (const id of this.#quoted.keys()) if (!ids.has(id)) this.#quoted.delete(id);
  }

  /** USD per token: a dollar for a stablecoin, the fresh mid of its perp otherwise. */
  #usd(asset: string): DecimalString | undefined {
    const reference = swapReference(asset);
    if (reference === undefined) return undefined;
    if (reference.kind === 'usd') return ONE_DOLLAR;
    const mark = this.#deps.mark?.(perpAssetId(HYPERLIQUID, reference.coin)) ?? null;
    if (mark === null || this.#deps.now().getTime() - mark.at.getTime() > MARK_MAX_AGE_MS) return undefined;
    return mark.price;
  }

  #fromMarkets(swap: ArmedSwap): SeenPrice | undefined {
    const sell = this.#usd(swap.sell);
    const buy = this.#usd(swap.buy);
    if (sell === undefined || buy === undefined) return undefined;
    const price = priceOfReferences(swap.trigger.kind, sell, buy);
    return price === undefined ? undefined : { price, source: 'market' };
  }

  async #fromQuote(swap: ArmedSwap, wallet: string): Promise<SeenPrice | undefined> {
    const now = this.#deps.now().getTime();
    const last = this.#quoted.get(swap.id);
    if (last !== undefined && now - last.at < QUOTE_EVERY_MS) return last.seen;
    const seen = await this.#quote(swap, wallet);
    this.#quoted.set(swap.id, { at: now, seen });
    return seen;
  }

  async #quote(swap: ArmedSwap, wallet: string): Promise<SeenPrice | undefined> {
    if (swap.sellDecimals === undefined || swap.buyDecimals === undefined) return undefined;
    const result = await this.#deps.network.quote({
      chain: swap.chain,
      wallet,
      sell: swap.sell,
      buy: swap.buy,
      amount: swap.amount.toString(),
      slippageBps: swap.slippageBps,
    });
    if (result?.status !== 'quoted') return undefined;
    const price = priceOfSwap(
      swap.trigger.kind,
      { units: swap.amount, decimals: swap.sellDecimals },
      { units: BigInt(result.expectedBuy), decimals: swap.buyDecimals },
    );
    return price === undefined ? undefined : { price, source: 'quote' };
  }
}
