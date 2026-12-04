import { createHmac } from 'node:crypto';
import {
  addDecimals,
  cexChainId,
  decimal,
  parseAssetId,
  type ChainId,
  type DecimalString,
  type ExchangeHolding,
  type ExchangeId,
  type ExchangePlace,
  type Price,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';

export function hmacHex(secret: string, text: string): string {
  return createHmac('sha256', secret).update(text).digest('hex');
}

export function hmacBase64(secret: string, text: string): string {
  return createHmac('sha256', secret).update(text).digest('base64');
}

const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

/** An exchange's decimal text as an exact decimal, or undefined when it is empty or not a number. */
export function exchangeDecimal(text: string | null | undefined): DecimalString | undefined {
  const trimmed = (text ?? '').trim();
  return DECIMAL_TEXT.test(trimmed) ? decimal(trimmed) : undefined;
}

/**
 * Adds up an account's coins per place and symbol (an exchange often reports the same coin in
 * several wallets). Only positive totals are kept: debts are not read yet.
 */
export class HoldingsTotal {
  readonly #totals = new Map<string, { symbol: string; place: ExchangePlace; amount: DecimalString }>();

  add(symbol: string, place: ExchangePlace, value: string | null | undefined): void {
    const parsed = exchangeDecimal(value);
    if (parsed === undefined || symbol.trim() === '') return;
    const upper = symbol.trim().toUpperCase();
    const key = `${place}|${upper}`;
    const previous = this.#totals.get(key)?.amount ?? decimal('0');
    this.#totals.set(key, { symbol: upper, place, amount: addDecimals(previous, parsed) });
  }

  has(symbol: string, place: ExchangePlace): boolean {
    return this.#totals.has(`${place}|${symbol.toUpperCase()}`);
  }

  list(): ExchangeHolding[] {
    return [...this.#totals.values()].filter((h) => h.amount !== '0' && !h.amount.startsWith('-'));
  }
}

/** Earning products are read too, but a key without the permission to read them does not stop the rest. */
export async function optional<T>(read: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ProviderError && error.kind === 'rejected') return empty;
    throw error;
  }
}

/** Tickers change every second; one reading a minute is plenty for hourly snapshots. */
const TICKERS_TTL_MS = 60_000;
/** Coins are priced in USDT, counted as one dollar. */
export const QUOTE = 'USDT';

export interface ExchangePricesOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Prices of the coins held on an exchange from the exchange's own public tickers: each coin's last
 * price against USDT, USDT counted as one dollar. `load` gives every base symbol's price.
 */
export abstract class ExchangePrices implements PriceProvider {
  abstract readonly id: string;
  protected abstract readonly exchange: ExchangeId;
  protected readonly http: HttpClient;
  readonly #clock: Clock;
  #cache: { at: number; prices: Promise<Map<string, DecimalString>> } | undefined;

  constructor(options: ExchangePricesOptions) {
    this.http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  /** Base symbol (upper case) → price in USDT. */
  protected abstract load(): Promise<Map<string, DecimalString>>;

  #chain(): ChainId {
    return cexChainId(this.exchange);
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#chain();
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const wanted = request.assets.filter((a) => parseAssetId(a).chainId === this.#chain());
    if (wanted.length === 0) return { prices: [], assets: [] };
    const tickers = await this.#tickers();
    const provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const prices: Price[] = wanted.flatMap((assetId) => {
      const symbol = parseAssetId(assetId).assetReference;
      const usd = symbol === QUOTE ? decimal('1') : tickers.get(symbol);
      return usd === undefined ? [] : [{ assetId, usd, provenance }];
    });
    return { prices, assets: [] };
  }

  #tickers(): Promise<Map<string, DecimalString>> {
    const now = this.#clock.now();
    if (this.#cache && now - this.#cache.at < TICKERS_TTL_MS) return this.#cache.prices;
    const prices = this.load();
    this.#cache = { at: now, prices };
    prices.catch(() => {
      this.#cache = undefined;
    });
    return prices;
  }
}

/** `BTCUSDT` → `BTC` (only pairs quoted in USDT; zero or missing prices left out). */
export function usdtPairs(
  pairs: readonly { pair: string; price: string | null | undefined }[],
): Map<string, DecimalString> {
  const out = new Map<string, DecimalString>();
  for (const { pair, price } of pairs) {
    const upper = pair.toUpperCase().replace('-', '');
    const value = exchangeDecimal(price);
    if (!upper.endsWith(QUOTE) || value === undefined || value === '0' || value.startsWith('-')) continue;
    out.set(upper.slice(0, -QUOTE.length), value);
  }
  return out;
}

export function invalid(http: HttpClient, what: string): ProviderError {
  return new ProviderError(http.service, 'invalid-response', what);
}
