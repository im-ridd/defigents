import {
  ARCH,
  decimal,
  divideDecimals,
  perpAssetId,
  type AssetId,
  type DecimalString,
  type Instrument,
  type MarketTick,
} from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import { z } from 'zod';
import { coinPrice, whole } from './units.ts';

/** Arch's markets as the exchange lists them, and the ones the app trades. */

export const Markets = z.array(
  z.object({
    market: z.number().int().nonnegative(),
    symbol: z.string().min(1),
    lots_per_unit: whole,
    mark_price: whole.nullable(),
    mark_at_ms: z.number().int().nonnegative().nullable(),
    marked: z.boolean(),
    initial_margin_ppm: z.number().int().positive(),
  }),
);
export type RawMarket = z.infer<typeof Markets>[number];
/** What sizes and prices of a market need to be read. */
export type MarketBook = ReadonlyMap<number, RawMarket>;

/**
 * Chosen by hand (ADR 0060): the coins whose price for about 1,000 USD was within 16 basis points on
 * 2026-12-27. The maker of Arch prices everything: volumes say little of what an order would pay.
 */
const COINS: ReadonlySet<string> = new Set(
  'BTC ETH SOL ZEC XRP HYPE NEAR BNB DOGE ENA ADA SUI UNI AAVE LINK AVAX WLD TAO ARB LTC BCH XMR APT'.split(' '),
);

/** Arch has no smallest order: below this fees and prices in whole lots weigh too much. */
const MIN_NOTIONAL = decimal('5');
const ONE = decimal('1');
const PPM = 1_000_000;
/** A lot of a coin, and the smallest step of its price, are powers of ten. */
const PLACES = 12;

const coinOf = (symbol: string): string => symbol.replace(/-PERP$/, '');
export const marketOf = (symbol: string): AssetId => perpAssetId(ARCH, coinOf(symbol));

/** The market as mandates and orders name it: the signer writes both numbers in what it signs. */
export const marketRef = ({ market, lots_per_unit: lots }: Pick<RawMarket, 'market' | 'lots_per_unit'>): string =>
  `${String(market)}:${String(lots)}`;

const REF = /^(\d{1,5}):(\d{1,15})$/;

export function parseMarketRef(ref: string): { readonly market: number; readonly lotsPerCoin: bigint } | undefined {
  const [, market, lots] = REF.exec(ref) ?? [];
  if (market === undefined || lots === undefined || BigInt(lots) === 0n) return undefined;
  return { market: Number(market), lotsPerCoin: BigInt(lots) };
}

const isTraded = ({ symbol, lots_per_unit: lots }: RawMarket): boolean => COINS.has(coinOf(symbol)) && lots > 0n;

const lotOf = (lots: bigint): DecimalString => divideDecimals(ONE, decimal(String(lots)), PLACES) ?? ONE;

export function instrumentsOf(markets: readonly RawMarket[]): Instrument[] {
  return markets.filter(isTraded).map((raw) => ({
    venue: ARCH,
    market: marketOf(raw.symbol),
    symbol: coinOf(raw.symbol),
    venueRef: marketRef(raw),
    kind: 'perp',
    lot: lotOf(raw.lots_per_unit),
    price: { kind: 'tick', tick: coinPrice(1n, raw.lots_per_unit) },
    minNotional: MIN_NOTIONAL,
    maxLeverage: Math.max(1, Math.floor(PPM / raw.initial_margin_ppm)),
  }));
}

export function marksOf(markets: readonly RawMarket[]): MarketTick[] {
  return markets.filter(isTraded).flatMap(({ symbol, lots_per_unit, mark_price, mark_at_ms, marked }): MarketTick[] => {
    if (!marked || mark_price === null || mark_at_ms === null || mark_price <= 0n) return [];
    const price = coinPrice(mark_price, lots_per_unit);
    return [{ market: marketOf(symbol), kind: 'mark', price, at: new Date(mark_at_ms) }];
  });
}

export const bookOf = (markets: readonly RawMarket[]): MarketBook => new Map(markets.map((m) => [m.market, m]));

const KEPT_MS = 60_000;

/** The markets as last read: every reading of an account needs them to turn lots into coins. */
export class ArchMarkets {
  readonly #exchange: { markets(): Promise<readonly RawMarket[]> };
  readonly #clock: Clock;
  #book: MarketBook = new Map();
  #readAt = Number.NEGATIVE_INFINITY;

  constructor(exchange: { markets(): Promise<readonly RawMarket[]> }, clock: Clock = systemClock) {
    this.#exchange = exchange;
    this.#clock = clock;
  }

  /** Read now. */
  async read(): Promise<readonly RawMarket[]> {
    const markets = await this.#exchange.markets();
    this.#book = bookOf(markets);
    this.#readAt = this.#clock.now();
    return markets;
  }

  /** At most a minute old. */
  async book(): Promise<MarketBook> {
    if (this.#clock.now() - this.#readAt >= KEPT_MS) await this.read();
    return this.#book;
  }

  /** As they were at the last reading, without asking. */
  get known(): MarketBook {
    return this.#book;
  }
}
