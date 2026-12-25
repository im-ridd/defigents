import { compareDecimals, decimal, PACIFICA, perpAssetId, type Instrument } from '@defigents/core';
import type { RawMarket, RawPrice } from './api.ts';

/**
 * The perp markets of Pacifica as the app trades them (Agents 8-4). The venue lists stocks, metals,
 * currencies and coins alike and does not tell which is which, and most of them hardly trade: a
 * position is opened only on the coins listed here, while enough changes hands. Closing always works.
 */

/** What must have traded there in the last day, in USDC. */
const LEAST_VOLUME = decimal('250000');

/**
 * Its markets on coins on 2026-12-25, written down: a new one is added by hand once it is clear what
 * it is. Left out for that reason: ANT, CHIP, PONS, SPCX, XTEN.
 */
const COINS: ReadonlySet<string> = new Set(
  (
    'BTC ETH SOL HYPE ZEC XRP LIT XMR BNB PUMP BP ENA NEAR VVV AAVE STRK WLD TAO BCH UNI TRUMP LINK ZRO PENGU JUP ' +
    'SUI MON WLFI FARTCOIN DOGE LTC ADA XPL kPEPE VIRTUAL WIF ICP KAITO ARB ASTER MEGA AVAX kBONK CRV ZK LDO 2Z ' +
    'USELESS kSHIB PIPPIN'
  ).split(' '),
);

function whyNotOpened(market: RawMarket, price: RawPrice | undefined): string | undefined {
  if (!COINS.has(market.symbol)) return 'Only coins are traded on Pacifica from here';
  if (price === undefined || compareDecimals(price.volume_24h, LEAST_VOLUME) < 0) {
    return 'Too little trades on this market on Pacifica: less than 250,000 USDC in the last day';
  }
  return undefined;
}

/** Every perp market, with the reason where no position is opened. */
export function instrumentsOf(markets: readonly RawMarket[], prices: readonly RawPrice[]): Instrument[] {
  const priceOf = new Map(prices.map((p) => [p.symbol, p]));
  return markets
    .filter((m) => m.instrument_type === 'perpetual')
    .map((m) => {
      const closeOnly = whyNotOpened(m, priceOf.get(m.symbol));
      return {
        venue: PACIFICA,
        market: perpAssetId(PACIFICA, m.symbol),
        symbol: m.symbol,
        venueRef: m.symbol,
        kind: 'perp',
        lot: m.lot_size,
        price: { kind: 'tick', tick: m.tick_size },
        minNotional: m.min_order_size,
        maxLeverage: m.max_leverage,
        ...(closeOnly === undefined ? {} : { closeOnly }),
      };
    });
}
