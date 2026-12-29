import {
  addDecimals,
  compareDecimals,
  decimal,
  DEPOSIT_SWAP_COINS,
  divideDecimals,
  evmChainId,
  nativeAssetId,
  parseAssetId,
  SWAP_OWN_COINS,
  type AssetId,
  type ChainId,
  type DecimalString,
  type Price,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
  type Provenance,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const KRAKEN_TICKER_URL = 'https://api.kraken.com/0/public/Ticker';

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, xmr, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
/** The dollar market of each coin, by the name Kraken answers with. */
const MARKETS: ReadonlyMap<AssetId, string> = new Map([
  [btc.asset, 'XXBTZUSD'],
  [eth.asset, 'XETHZUSD'],
  [sol.asset, 'SOLUSD'],
  [ltc.asset, 'XLTCZUSD'],
  [usdtTron.asset, 'USDTZUSD'],
  [usdcArbitrum.asset, 'USDCUSD'],
  [xmr.asset, 'XXMRZUSD'],
  [ethArbitrum.asset, 'XETHZUSD'],
  [usdcEthereum.asset, 'USDCUSD'],
  [usdcSolana.asset, 'USDCUSD'],
  [nativeAssetId(evmChainId(10), 60), 'XETHZUSD'],
  [nativeAssetId(evmChainId(8453), 60), 'XETHZUSD'],
  [nativeAssetId(evmChainId(56), 714), 'BNBUSD'],
  [nativeAssetId(evmChainId(137), 966), 'POLUSD'],
  [nativeAssetId(evmChainId(43_114), 9000), 'AVAXUSD'],
  [nativeAssetId(parseAssetId(usdtTron.asset).chainId, 195), 'TRXUSD'],
  [SWAP_OWN_COINS.doge, 'XDGUSD'],
  [SWAP_OWN_COINS.bch, 'BCHUSD'],
  [SWAP_OWN_COINS.dash, 'DASHUSD'],
  [SWAP_OWN_COINS.zec, 'XZECZUSD'],
  [SWAP_OWN_COINS.ton, 'TONUSD'],
  [SWAP_OWN_COINS.sui, 'SUIUSD'],
  [SWAP_OWN_COINS.apt, 'APTUSD'],
  [SWAP_OWN_COINS.ada, 'ADAUSD'],
  [SWAP_OWN_COINS.near, 'NEARUSD'],
  [SWAP_OWN_COINS.strk, 'STRKUSD'],
  [SWAP_OWN_COINS.xrp, 'XXRPZUSD'],
  [SWAP_OWN_COINS.xlm, 'XXLMZUSD'],
]);
/** The coins it can price. */
export const KRAKEN_COINS: readonly AssetId[] = [...MARKETS.keys()];
const CHAINS: ReadonlySet<ChainId> = new Set(KRAKEN_COINS.map((asset) => parseAssetId(asset).chainId));
const PRICE_DECIMALS = 8;

const Errors = z.object({ error: z.array(z.string()) });
const PriceText = z.string().regex(/^\d+(?:\.\d+)?$/u);
const Side = z.tuple([PriceText], z.unknown());
const Answer = z.object({ result: z.record(z.string(), z.object({ a: Side, b: Side })) });

/** Kraken says it with HTTP 200. */
export function isKrakenRateLimit(body: unknown): boolean {
  const errors = Errors.safeParse(body).data?.error ?? [];
  return errors.some((e) => /rate limit|too many requests/iu.test(e));
}

/** Halfway between the best offers; undefined when a side of the book is empty. */
function middle(ask: DecimalString, bid: DecimalString): DecimalString | undefined {
  const zero = decimal('0');
  if (compareDecimals(ask, zero) <= 0 || compareDecimals(bid, zero) <= 0) return undefined;
  return divideDecimals(addDecimals(ask, bid), decimal('2'), PRICE_DECIMALS);
}

export interface KrakenOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * The market prices of the coins of the swaps with a deposit address (ADR 0056), of this very moment and
 * all from one call: halfway between Kraken's best offers in dollars, no key. A price some minutes old
 * would hide costs of a few tenths of a percent. Not one of the app's price sources.
 */
export class KrakenPrices implements PriceProvider {
  readonly id = 'kraken';
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: KrakenOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return CHAINS.has(chain);
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const asked = new Map<AssetId, string>();
    for (const asset of request.assets) {
      const market = MARKETS.get(asset);
      if (market !== undefined) asked.set(asset, market);
    }
    if (asked.size === 0) return { prices: [], assets: [] };
    const body = await this.#http.json({ url: `${KRAKEN_TICKER_URL}?pair=${[...new Set(asked.values())].join(',')}` });
    const errors = Errors.safeParse(body).data?.error ?? [];
    if (errors.length > 0) throw new ProviderError(this.#http.service, 'rejected', errors.join('; ').slice(0, 160));
    const parsed = Answer.safeParse(body);
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'invalid tickers');
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const prices: Price[] = [];
    for (const [asset, market] of asked) {
      const ticker = parsed.data.result[market];
      const usd = ticker && middle(decimal(ticker.a[0]), decimal(ticker.b[0]));
      if (usd !== undefined) prices.push({ assetId: asset, usd, provenance });
    }
    return { prices, assets: [] };
  }
}
