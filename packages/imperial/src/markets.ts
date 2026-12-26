import {
  compareDecimals,
  decimal,
  IMPERIAL,
  lotOfDecimals,
  perpAssetId,
  type AssetId,
  type Instrument,
} from '@defigents/core';
import type { RawMarket } from './api.ts';

/**
 * The perp markets of Imperial as the app trades them (ADR 0057). It lists over three hundred, most
 * of which nobody trades there: a position is opened only on the coins written here. Closing always
 * works.
 */

/** What must have traded in the last day where Imperial takes its prices from, in dollars. */
const LEAST_VOLUME = decimal('250000');
/** The smallest limit order, as its documentation says; one rule for every order. */
const LEAST_ORDER = decimal('15');

/**
 * The coins, with the address that stands for each in the list of an account's orders, the only
 * reading that does not name the market. Read from orders and trades of public accounts on
 * 2026-12-26; a new one is added by hand the same way.
 */
const COINS: ReadonlyMap<string, string> = new Map([
  ['BTC', '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh'],
  ['ETH', '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'],
  ['SOL', 'So11111111111111111111111111111111111111112'],
  ['HYPE', '98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g'],
  ['ZEC', '86YbcM1ZskBjdyajRBCToMjh34GXtFGGqZR3GGTYTf1h'],
  ['XRP', '86YbcM1ZskBjdyajRBCToMjT5S1a8TgQ3njonwwZs64F'],
  ['BNB', '86YbcM1ZskBjdyajRBCToMgjQ2emvGcJMgoEQg6oQxLX'],
  ['LIT', '86YbcM1ZskBjdyajRBCToMhxt3K9S8Kg2wxYkbesXgMD'],
  ['AAVE', '86YbcM1ZskBjdyajRBCToMgbsfMd4NmPYT4rqtVPHZV9'],
  ['NEAR', '86YbcM1ZskBjdyajRBCToMiD6EWfe1vadhG8qUH8oAFq'],
  ['WLD', '86YbcM1ZskBjdyajRBCToMjKkDekUcQBQKaVXb5ZT7qy'],
  ['ENA', '86YbcM1ZskBjdyajRBCToMh6tE4xw7HvH1fPQXa7mzzs'],
  ['TAO', '86YbcM1ZskBjdyajRBCToMiwxEes14kLFa1ZcGDehs3u'],
  ['SUI', '86YbcM1ZskBjdyajRBCToMiqMFUM55pLfY1nYyQeCFYT'],
]);
const SYMBOLS: ReadonlyMap<string, string> = new Map([...COINS].map(([symbol, address]) => [address, symbol]));

export const marketOf = (symbol: string): AssetId => perpAssetId(IMPERIAL, symbol);

/** The market of an order; one that is not of our coins goes by its address. */
export const marketOfAddress = (address: string): AssetId => marketOf(SYMBOLS.get(address) ?? address);

function whyNotOpened(market: RawMarket): string | undefined {
  if (!COINS.has(market.symbol)) return 'Only the most traded coins are opened on Imperial from here';
  if (market.reduceOnly) return 'Imperial only lets positions be closed on this market right now';
  if (compareDecimals(market.dailyQuoteTokenVolume ?? decimal('0'), LEAST_VOLUME) < 0) {
    return 'This market trades too little: less than 250,000 USD in the last day';
  }
  return undefined;
}

/** Every market, with the reason where no position is opened. */
export function instrumentsOf(markets: readonly RawMarket[]): Instrument[] {
  return markets.map((m) => {
    const closeOnly = whyNotOpened(m);
    return {
      venue: IMPERIAL,
      market: marketOf(m.symbol),
      symbol: m.symbol,
      venueRef: m.symbol,
      kind: 'perp',
      lot: lotOfDecimals(m.sizeDecimals),
      price: { kind: 'tick', tick: lotOfDecimals(m.priceDecimals) },
      minNotional: LEAST_ORDER,
      maxLeverage: Math.max(1, Math.floor(m.maxLeverage)),
      ...(closeOnly === undefined ? {} : { closeOnly }),
    };
  });
}
