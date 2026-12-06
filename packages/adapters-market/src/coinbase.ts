import {
  addDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  type DecimalString,
  type MarketMetric,
  type MarketMetricsProvider,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalText, figure, readJson } from './shared.ts';

export const COINBASE_API_URL = 'https://api.exchange.coinbase.com/products';
export const BINANCE_SPOT_PRICE_URL = 'https://api.binance.com/api/v3/ticker/price';
/** The coins whose US demand is read: where the ETFs and the US funds buy. */
const COINS = ['BTC', 'ETH'] as const;
const PREMIUM_PLACES = 6;
const MINUS_ONE = decimal('-1');

const Ticker = z.object({ price: DecimalText, time: z.string().refine((t) => Number.isFinite(Date.parse(t))) });
const SpotPrices = z.array(z.object({ symbol: z.string(), price: DecimalText }));

export interface CoinbasePremiumOptions {
  readonly http: HttpClient;
}

/**
 * The Coinbase premium (SM-2h): how much more BTC and ETH cost in dollars on Coinbase, where US
 * buyers trade, than in USDT on Binance, with USDT valued at its Coinbase price. Positive when the
 * US buys harder than the rest of the world. Four public calls; the time is Coinbase's.
 */
export class CoinbasePremium implements MarketMetricsProvider {
  readonly id = 'coinbase-premium';
  readonly #http: HttpClient;

  constructor(options: CoinbasePremiumOptions) {
    this.#http = options.http;
  }

  async metrics(): Promise<readonly MarketMetric[]> {
    const ticker = (product: string) =>
      readJson(this.#http, `${COINBASE_API_URL}/${product}/ticker`, Ticker, `${product} ticker`);
    const tether = await ticker('USDT-USD');
    const symbols = encodeURIComponent(JSON.stringify(COINS.map((c) => `${c}USDT`)));
    const binance = await readJson(
      this.#http,
      `${BINANCE_SPOT_PRICE_URL}?symbols=${symbols}`,
      SpotPrices,
      'spot prices',
    );
    const out: MarketMetric[] = [];
    for (const coin of COINS) {
      const usd = await ticker(`${coin}-USD`);
      const usdt = binance.find((p) => p.symbol === `${coin}USDT`)?.price;
      const value = usdt === undefined ? undefined : premium(usd.price, usdt, tether.price);
      if (value === undefined) throw new ProviderError(this.#http.service, 'invalid-response', `no ${coin} price`);
      out.push(figure('coinbase', 'coinbase-premium', coin, value, Date.parse(usd.time)));
    }
    return out;
  }
}

/** Dollar price over the USDT price in dollars, minus one. */
function premium(usd: DecimalString, usdt: DecimalString, tether: DecimalString): DecimalString | undefined {
  const ratio = divideDecimals(usd, multiplyDecimals(usdt, tether), PREMIUM_PLACES);
  return ratio === undefined ? undefined : addDecimals(ratio, MINUS_ONE);
}
