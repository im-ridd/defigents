import {
  amount,
  decimal,
  divideDecimals,
  inPerpScope,
  multiplyDecimals,
  valueOf,
  type DecimalString,
  type MarketScope,
  type PerpBook,
  type PerpBookLevel,
  type PerpQuote,
  type PerpQuoteProvider,
  type PerpTape,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DecimalNumber, readJson, rowsOf, tapeOfTrades } from './shared.ts';

export const ARCH_API_URL = 'https://perps.arch.network/v2';
const PERP = /^([A-Z0-9]+)-PERP$/;
/** Arch counts money in millionths of a USD. */
const ATOM_DECIMALS = 6;
const PER_MILLION = decimal('0.000001');
const SIZE_PLACES = 12;
const SPREAD_PLACES = 8;
/** The most trades it gives. */
const LAST_TRADES = 200;

const atoms = z.number().int();
const lots = z.number().int().positive();

const Market = z.object({
  market: z.number().int().nonnegative(),
  symbol: z.string(),
  lots_per_unit: lots,
  /** False until the venue has priced the market since it last started: nothing trades meanwhile. */
  marked: z.literal(true),
  mark_price: atoms.positive(),
  /** What the maker asks for about 1,000 USD; null while it gives no price. */
  bid: atoms.nullable(),
  ask: atoms.nullable(),
  funding_rate_ppm_per_hour: DecimalNumber,
  /** Null while the venue has not counted a whole day. */
  volume_24h: atoms.nullable(),
  /** Only around a share split. */
  split: z.object({ closed: z.boolean() }).nullish(),
});

const Curve = z.object({
  lots_per_unit: lots,
  /** The largest order the curve covers. */
  max_lots: lots,
  age_ms: z.number(),
  valid_for_ms: z.number(),
  model: z
    .object({
      mid: z.number().positive(),
      buy_bps: z.number(),
      sell_bps: z.number(),
      bps_per_100k: z.number().nonnegative(),
      impact_k: z.number().nonnegative(),
    })
    .nullable(),
});
type Model = NonNullable<z.infer<typeof Curve>['model']>;

const Trades = z.object({
  lots_per_unit: lots,
  trades: z.array(z.object({ time_ms: z.number().int(), price: atoms.positive() })),
});

/** Prices are by the lot, and a coin is made of several. */
const usd = (value: number, lotsPerCoin = 1): DecimalString =>
  valueOf(amount(BigInt(value), ATOM_DECIMALS), decimal(String(lotsPerCoin)));

/** USD the curve is read at: an order in between pays a little more than the maker asks. */
const LADDER = [100, 250, 500, 1000, 2500, 5000, 10_000, 25_000, 50_000, 100_000];

/** The price of a whole order of so many USD, by the formula of Arch's documentation. */
function priceOf(model: Model, notional: number, direction: 1 | -1): number {
  const impact = (model.bps_per_100k * notional) / 100_000 + model.impact_k * Math.sqrt(notional);
  const away = (direction === 1 ? model.buy_bps : model.sell_bps) + impact;
  return model.mid * (1 + (direction * away) / 10_000);
}

/**
 * One side of the maker's curve as an order book: each step costs what the order grown by it costs more.
 * The curve is in plain numbers; the prices are rounded against the order to whole atoms, as Arch does.
 */
function sideOf({ model, lots_per_unit, max_lots }: PricedCurve, direction: 1 | -1): PerpBookLevel[] {
  const sizes = LADDER.map((notional) => Math.min(Math.floor((notional / model.mid) * lots_per_unit), max_lots));
  const totalOf = (size: number): number => size * priceOf(model, (size / lots_per_unit) * model.mid, direction);
  return sizes.flatMap((size, i) => {
    const before = sizes[i - 1] ?? 0;
    if (size <= before) return [];
    const marginal = (totalOf(size) - totalOf(before)) / (size - before);
    const perLot = (marginal * 10 ** ATOM_DECIMALS) / lots_per_unit;
    const coins = divideDecimals(decimal(String(size - before)), decimal(String(lots_per_unit)), SIZE_PLACES);
    if (coins === undefined) return [];
    return [{ price: usd(direction === 1 ? Math.ceil(perLot) : Math.floor(perLot), lots_per_unit), size: coins }];
  });
}
type PricedCurve = z.infer<typeof Curve> & { readonly model: Model };

/** How far apart the maker's prices are; unknown while it gives none. */
function spreadOf({ bid, ask, mark_price }: z.infer<typeof Market>): Pick<PerpQuote, 'spread'> {
  if (bid === null || ask === null) return {};
  const spread = divideDecimals(decimal(String(ask - bid)), decimal(String(mark_price)), SPREAD_PLACES);
  return spread === undefined ? {} : { spread };
}

/**
 * Arch's perpetuals (ADR 0047): one maker stands behind every price, so its order book is the maker's
 * price curve. Public prices, funding paid every hour.
 */
export class ArchPerps implements PerpQuoteProvider {
  readonly id = 'arch-perps';
  readonly venue = 'arch';
  readonly #http: HttpClient;
  /** Arch names its markets by number: read with the quotes, or on their own when asked first. */
  #markets = new Map<string, number>();

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async quotes(scope?: MarketScope): Promise<readonly PerpQuote[]> {
    const markets = await this.#open();
    return markets.flatMap(({ coin, market }) => {
      if (!inPerpScope(coin, scope)) return [];
      return [
        {
          venue: this.venue,
          coin,
          mark: usd(market.mark_price, market.lots_per_unit),
          funding: multiplyDecimals(market.funding_rate_ppm_per_hour, PER_MILLION),
          volume24h: usd(market.volume_24h ?? 0),
          ...spreadOf(market),
        },
      ];
    });
  }

  /** The markets open for trading, their numbers kept. */
  async #open(): Promise<{ readonly coin: string; readonly market: z.infer<typeof Market> }[]> {
    const what = 'markets';
    const rows = await readJson(this.#http, `${ARCH_API_URL}/markets`, z.array(z.unknown()), what);
    const open = rowsOf(rows, Market, this.#http.service, what).flatMap((market) => {
      const coin = PERP.exec(market.symbol)?.[1];
      return coin === undefined || market.split?.closed === true ? [] : [{ coin, market }];
    });
    this.#markets = new Map(open.map(({ coin, market }) => [coin, market.market]));
    return open;
  }

  async #numberOf(coin: string): Promise<string> {
    if (this.#markets.size === 0) await this.#open();
    const id = this.#markets.get(coin);
    if (id === undefined) throw new ProviderError(this.#http.service, 'rejected', `no market for ${coin}`);
    return String(id);
  }

  async book(coin: string): Promise<PerpBook> {
    const id = await this.#numberOf(coin);
    const curve = await readJson(this.#http, `${ARCH_API_URL}/maker-quotes/${id}`, Curve, 'price curve');
    const { model, age_ms, valid_for_ms } = curve;
    if (model === null || age_ms > valid_for_ms) {
      throw new ProviderError(this.#http.service, 'rejected', `its maker gives no price for ${coin} now`);
    }
    const priced = { ...curve, model };
    return { bids: sideOf(priced, -1), asks: sideOf(priced, 1) };
  }

  /** From the last trades: Arch's candles follow the outside price, traded or not. */
  async tape(coin: string, from: number, minutes: number): Promise<PerpTape> {
    const id = await this.#numberOf(coin);
    const url = `${ARCH_API_URL}/trades?market=${id}&limit=${String(LAST_TRADES)}`;
    const { lots_per_unit, trades } = await readJson(this.#http, url, Trades, 'trades');
    const priced = trades.map((t) => ({ at: t.time_ms, price: usd(t.price, lots_per_unit) }));
    return tapeOfTrades(priced, LAST_TRADES, from, minutes);
  }
}
