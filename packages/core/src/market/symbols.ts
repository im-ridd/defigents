import type { MarketScope } from './model.ts';

/**
 * The same coin under each venue's name (SM-2h): Hyperliquid counts small coins by the thousand
 * with a `k` (`kPEPE`), Binance and Bybit with a number (`1000PEPE`, `1000000MOG`), OKX not at all
 * (`PEPE`). Funding and open interest in dollars do not depend on that unit, so the coins are
 * joined on the bare name.
 */

/** A thousand-unit Hyperliquid coin: a `k` before an upper-case name. */
const THOUSANDS = /^k(?=[A-Z0-9])/;
/** A unit prefix of the other venues: a power of ten or `1M` before the name. */
const UNIT_PREFIX = /^(?:1000000000|10000000|1000000|100000|10000|1000|1M)(?=[A-Z])/;

/** The bare name of a Hyperliquid coin: `kPEPE` → `PEPE`. */
export function coinBase(coin: string): string {
  return coin.replace(THOUSANDS, '');
}

/** The bare name of another venue's base asset: `1000PEPE` → `PEPE`, `BTC` → `BTC`. */
export function venueBase(base: string): string {
  return base.toUpperCase().replace(UNIT_PREFIX, '');
}

/**
 * The name a venue's base asset is recorded under: within a scope, the Hyperliquid coin it is
 * (undefined when outside it); without one, its bare name.
 */
export function scopeNamer(scope?: MarketScope): (base: string) => string | undefined {
  if (scope === undefined) return (base) => venueBase(base);
  const byBase = new Map(scope.coins.map((coin) => [coinBase(coin).toUpperCase(), coin]));
  return (base) => byBase.get(venueBase(base));
}

/** A Hyperliquid coin Binance may list: letters and digits, with the thousands `k` or not. */
const BINANCE_COIN = /^k?[A-Z0-9]{2,15}$/;

/**
 * The symbol of the USDT perpetual on Binance futures for a Hyperliquid coin, in the same unit:
 * `BTC` → `BTCUSDT`, `kPEPE` → `1000PEPEUSDT`. Undefined for a name Binance cannot have (HIP-3
 * markets, odd characters); whether Binance lists it is the source's to find out.
 */
export function binancePerpSymbol(coin: string): string | undefined {
  if (!BINANCE_COIN.test(coin)) return undefined;
  const base = coinBase(coin);
  return base === coin ? `${coin}USDT` : `1000${base}USDT`;
}
