import { compareDecimals, divideDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';

/**
 * Which coin a token is (the user's request of 2026-12-02): BTC, WBTC and cbBTC are Bitcoin,
 * WETH is Ether, wSOL is Solana, USDC is USD Coin on every network. A token belongs to a coin by
 * its symbol AND by its price: an official wrapped or bridged token trades at the coin's price,
 * a lookalike does not. Used by the home (coins instead of tokens) and by the yield suggestions
 * (ADR 0020). Pure.
 */
export interface CoinDefinition {
  readonly key: string;
  readonly name: string;
  readonly symbol: string;
  /** Symbols (upper case) of the coin and of its official wrapped or bridged tokens. */
  readonly symbols: readonly string[];
  /** A US dollar stablecoin: other dollar stablecoins are "similar" (ADR 0020). */
  readonly usdStable?: boolean;
}

export const COINS: readonly CoinDefinition[] = [
  { key: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', symbols: ['BTC', 'WBTC', 'CBBTC', 'BTCB', 'BTC.B', 'TBTC'] },
  { key: 'ethereum', name: 'Ethereum', symbol: 'ETH', symbols: ['ETH', 'WETH'] },
  { key: 'solana', name: 'Solana', symbol: 'SOL', symbols: ['SOL', 'WSOL'] },
  // Steem/Hive Power is shown in STEEM/HIVE (SP/HP) and priced as such.
  { key: 'steem', name: 'Steem', symbol: 'STEEM', symbols: ['STEEM', 'SP'] },
  { key: 'hive', name: 'Hive', symbol: 'HIVE', symbols: ['HIVE', 'HP'] },
  { key: 'usd-coin', name: 'USD Coin', symbol: 'USDC', symbols: ['USDC', 'USDC.E', 'USDBC'], usdStable: true },
  {
    key: 'tether',
    name: 'Tether',
    symbol: 'USDT',
    symbols: ['USDT', 'USDT0', 'USD₮0', 'USDT.E', 'USD₮'],
    usdStable: true,
  },
  { key: 'dai', name: 'Dai', symbol: 'DAI', symbols: ['DAI', 'DAI.E'], usdStable: true },
  { key: 'bnb', name: 'BNB', symbol: 'BNB', symbols: ['BNB', 'WBNB'] },
  { key: 'polygon', name: 'Polygon', symbol: 'POL', symbols: ['POL', 'WPOL', 'MATIC', 'WMATIC'] },
  { key: 'avalanche', name: 'Avalanche', symbol: 'AVAX', symbols: ['AVAX', 'WAVAX'] },
  { key: 'tron', name: 'TRON', symbol: 'TRX', symbols: ['TRX', 'WTRX'] },
  // Toncoin trades as GRAM since 2026 (HTX, Binance, and the price feeds' symbol).
  { key: 'toncoin', name: 'Toncoin', symbol: 'TON', symbols: ['TON', 'GRAM'] },
  { key: 'dogecoin', name: 'Dogecoin', symbol: 'DOGE', symbols: ['DOGE'] },
  { key: 'litecoin', name: 'Litecoin', symbol: 'LTC', symbols: ['LTC'] },
  { key: 'cronos', name: 'Cronos', symbol: 'CRO', symbols: ['CRO', 'WCRO'] },
  { key: 'cosmos', name: 'Cosmos Hub', symbol: 'ATOM', symbols: ['ATOM'] },
  { key: 'thorchain', name: 'THORChain', symbol: 'RUNE', symbols: ['RUNE'] },
  { key: 'kaspa', name: 'Kaspa', symbol: 'KAS', symbols: ['KAS'] },
];

/** A token priced outside this band around the coin's price is not that coin. */
const LOW = decimal('0.95');
const HIGH = decimal('1.05');
/** A dollar stablecoin trades within 2% of a dollar. */
const USD_LOW = decimal('0.98');
const USD_HIGH = decimal('1.02');

/** The listed coin a symbol names (case-insensitive), if any. */
export function coinOfSymbol(symbol: string | null | undefined): CoinDefinition | undefined {
  if (symbol === null || symbol === undefined) return undefined;
  const upper = symbol.toUpperCase();
  return COINS.find((c) => c.symbols.includes(upper));
}

/** The two prices are within 5% of each other: the same coin. */
export function sameCoinPrice(price: DecimalString, reference: DecimalString): boolean {
  const ratio = divideDecimals(price, reference, 6);
  return ratio !== undefined && compareDecimals(ratio, LOW) >= 0 && compareDecimals(ratio, HIGH) <= 0;
}

/**
 * A wider band for the official tokens of a listed coin on the home page (WETH beside ETH): in a
 * fast market the feeds of wrapped tokens lag the coin's (seen 2026-12-04: ETH fell 7% in an hour
 * and DefiLlama's WETH stayed 5.5% apart). A lookalike sits far further off, or has no price.
 */
const LISTED_LOW = decimal('0.9');
const LISTED_HIGH = decimal('1.1');

/** The price of an official token of a listed coin is within 10% of the coin's: the same coin. */
export function sameListedCoinPrice(price: DecimalString, reference: DecimalString): boolean {
  const ratio = divideDecimals(price, reference, 6);
  return ratio !== undefined && compareDecimals(ratio, LISTED_LOW) >= 0 && compareDecimals(ratio, LISTED_HIGH) <= 0;
}

/** Trades within 2% of one US dollar. */
export function pricedAsDollar(price: DecimalString): boolean {
  return compareDecimals(price, USD_LOW) >= 0 && compareDecimals(price, USD_HIGH) <= 0;
}

/**
 * Tokens that follow a coin without being it (block 3g): BTC derivatives (LBTC, SolvBTC, uniBTC…)
 * trade at about the price of BTC; ETH staking tokens (stETH, wstETH, weETH, rETH…) at the price
 * of ETH or a little above, as their rewards accrue. They carry the coin's mark in their symbol.
 */
const FAMILIES: Readonly<Record<string, { mark: string; low: DecimalString; high: DecimalString }>> = {
  bitcoin: { mark: 'BTC', low: decimal('0.97'), high: decimal('1.03') },
  ethereum: { mark: 'ETH', low: decimal('0.97'), high: decimal('1.4') },
};

/** The coins that have derivatives (bitcoin, ethereum). */
export const FAMILY_COINS: readonly string[] = Object.keys(FAMILIES);

/**
 * A token of the coin's family that is not the coin itself: its symbol carries the coin's mark
 * and its price sits in the family's band around the coin's price.
 */
export function inFamilyOf(
  coinKey: string,
  symbol: string | null | undefined,
  price: DecimalString,
  reference: DecimalString,
): boolean {
  const family = FAMILIES[coinKey];
  if (family === undefined || symbol === null || symbol === undefined) return false;
  const upper = symbol.toUpperCase();
  if (!upper.includes(family.mark) || coinOfSymbol(upper)?.key === coinKey) return false;
  const ratio = divideDecimals(price, reference, 6);
  return ratio !== undefined && compareDecimals(ratio, family.low) >= 0 && compareDecimals(ratio, family.high) <= 0;
}
