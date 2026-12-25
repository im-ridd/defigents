import {
  coinOfSymbol,
  decimal,
  sameCoinPrice,
  type DecimalString,
  type AssetId,
  type Candle,
  type CandleInterval,
  type CandleProvider,
  type CandleRequest,
  type ChartAsset,
} from '@defigents/core';
import { mapConcurrent, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const BINANCE_KLINES_URL = 'https://api.binance.com/api/v3/klines';
/** Last price of every market (weight 4): which tickers Binance lists. */
export const BINANCE_PRICES_URL = 'https://api.binance.com/api/v3/ticker/price';

/**
 * Markets read together: an answer takes about 250 ms from the server (measured 2026-12-25), so one
 * after the other the two reads of 113 markets lasted a minute, whatever the spacing of the calls.
 */
const READS_AT_ONCE = 6;

/**
 * How Binance is called: at most 20 calls a second, 2400 of the 6000 weight a minute it allows per
 * IP (2 a read of candles). Reads in flight fail together, so a brief fault counts several
 * failures: the pause starts after two rounds of them, not at the first.
 */
export const BINANCE_GATE = {
  minIntervalMs: 50,
  breaker: { failureThreshold: 2 * READS_AT_ONCE, cooldownMs: 60_000 },
} as const;

/**
 * Markets in USDT of the listed coins (`core` coins), checked live on 2026-12-03. TON is listed
 * but no longer traded: the freshness check below drops it.
 */
const MARKETS: Readonly<Record<string, string>> = {
  bitcoin: 'BTCUSDT',
  ethereum: 'ETHUSDT',
  solana: 'SOLUSDT',
  steem: 'STEEMUSDT',
  hive: 'HIVEUSDT',
  bnb: 'BNBUSDT',
  polygon: 'POLUSDT',
  avalanche: 'AVAXUSDT',
  tron: 'TRXUSDT',
  toncoin: 'TONUSDT',
  dogecoin: 'DOGEUSDT',
  litecoin: 'LTCUSDT',
  cosmos: 'ATOMUSDT',
  thorchain: 'RUNEUSDT',
};

const INTERVAL_MS: Readonly<Record<CandleInterval, number>> = { '1h': 3_600_000, '1d': 86_400_000 };

/** A series whose last candle is older than this is a coin no longer traded there. */
const STALE_MS = 2 * 86_400_000;

/** [open time, open, high, low, close, …volume and the rest]. */
const KlineSchema = z.tuple([z.number().int(), z.string(), z.string(), z.string(), z.string()]).rest(z.unknown());
const KlinesSchema = z.array(z.unknown());

export interface BinanceCandlesOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/** The market of a listed coin (`core` coins), checked by hand. */
const listedMarket = (asset: ChartAsset): string | undefined => {
  const coin = coinOfSymbol(asset.symbol);
  return coin === undefined ? undefined : MARKETS[coin.key];
};

/** A ticker that may have a market of its own: letters and digits, not a dollar stablecoin. */
const TICKER = /^[A-Z0-9]{2,12}$/;
function tickerOf(asset: ChartAsset): string | undefined {
  const symbol = (asset.symbol ?? '').toUpperCase();
  if (!TICKER.test(symbol) || symbol === 'USDT') return undefined;
  return coinOfSymbol(symbol)?.usdStable === true ? undefined : symbol;
}

/** The list of markets and their last price changes slowly: read again after this. */
const MARKETS_TTL_MS = 6 * 3_600_000;
const TickerPrices = z.array(z.object({ symbol: z.string(), price: z.string() }));

function toCandle(raw: unknown): Candle | undefined {
  const row = KlineSchema.safeParse(raw);
  if (!row.success) return undefined;
  const [start, open, high, low, close] = row.data;
  try {
    return {
      start: new Date(start),
      open: decimal(open),
      high: decimal(high),
      low: decimal(low),
      close: decimal(close),
    };
  } catch {
    return undefined;
  }
}

/**
 * Real candles from Binance's public market data (no key, ADR 0021): the coins of `core` with a
 * USDT market, and any other token Binance lists at the token's price (LTC or DOT bridged to BNB
 * Chain, NEAR held on an exchange). One request per market even when several assets are the same
 * coin (ETH on every network). USDT is taken as a dollar.
 */
export class BinanceCandles implements CandleProvider {
  readonly id = 'binance-candles';
  readonly maxCandles = 1000;
  readonly #options: BinanceCandlesOptions;

  #markets: { at: number; prices: Promise<Map<string, DecimalString>> } | undefined;

  constructor(options: BinanceCandlesOptions) {
    this.#options = options;
  }

  /** The listed coins, and any other ticker that may have a USDT market (checked when read). */
  supports(asset: ChartAsset): boolean {
    return listedMarket(asset) !== undefined || tickerOf(asset) !== undefined;
  }

  /**
   * A listed coin's market; for any other token, `<ticker>USDT` when Binance lists it and its
   * last price is within 5% of the token's (a lookalike of the same ticker trades elsewhere).
   */
  async #marketOf(asset: ChartAsset): Promise<string | undefined> {
    const listed = listedMarket(asset);
    if (listed !== undefined) return listed;
    const ticker = tickerOf(asset);
    if (ticker === undefined || asset.priceUsd === undefined) return undefined;
    const market = `${ticker}USDT`;
    // Without the list of markets, only the listed coins are read this time.
    const prices = await this.#marketPrices().catch(() => undefined);
    const price = prices?.get(market);
    return price !== undefined && sameCoinPrice(price, asset.priceUsd) ? market : undefined;
  }

  #marketPrices(): Promise<Map<string, DecimalString>> {
    const now = (this.#options.clock ?? systemClock).now();
    if (this.#markets && now - this.#markets.at < MARKETS_TTL_MS) return this.#markets.prices;
    const prices = this.#loadMarkets();
    this.#markets = { at: now, prices };
    prices.catch(() => {
      this.#markets = undefined;
    });
    return prices;
  }

  async #loadMarkets(): Promise<Map<string, DecimalString>> {
    const { http } = this.#options;
    const parsed = TickerPrices.safeParse(await http.json({ url: BINANCE_PRICES_URL }));
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'invalid prices');
    const out = new Map<string, DecimalString>();
    for (const t of parsed.data) {
      try {
        out.set(t.symbol, decimal(t.price));
      } catch {
        // A malformed price leaves that market out.
      }
    }
    return out;
  }

  async getCandles(request: CandleRequest): Promise<ReadonlyMap<AssetId, readonly Candle[]>> {
    const byMarket = new Map<string, AssetId[]>();
    for (const asset of request.assets) {
      const market = await this.#marketOf(asset);
      if (market !== undefined) byMarket.set(market, [...(byMarket.get(market) ?? []), asset.asset]);
    }
    const read = await mapConcurrent([...byMarket], READS_AT_ONCE, async ([market, assets]) => {
      const candles = await this.#read(market, request.interval, request.from, request.count);
      return candles.length === 0 ? [] : assets.map((asset) => [asset, candles] as const);
    });
    return new Map(read.flat());
  }

  async #read(market: string, interval: CandleInterval, from: Date, count: number): Promise<Candle[]> {
    const { http } = this.#options;
    const limit = Math.max(1, Math.min(count, this.maxCandles));
    const url = `${BINANCE_KLINES_URL}?symbol=${market}&interval=${interval}&startTime=${String(from.getTime())}&limit=${String(limit)}`;
    const parsed = KlinesSchema.safeParse(await http.json({ url }));
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'invalid klines');
    const candles = parsed.data.flatMap((raw) => toCandle(raw) ?? []);
    const last = candles.at(-1);
    const now = (this.#options.clock ?? systemClock).now();
    // A window up to now whose last candle is old: a coin no longer traded. Windows of the past
    // (older history) end where they end.
    const upToNow = from.getTime() + limit * INTERVAL_MS[interval] >= now - STALE_MS;
    if (last === undefined || (upToNow && now - last.start.getTime() > STALE_MS)) return [];
    return candles;
  }
}
