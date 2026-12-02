import type { AssetHolding, CoinHolding } from '@defigents/api-contract';
import { compareDecimals, decimal, divideDecimals, sumDecimals, type DecimalString } from '@defigents/core';

/**
 * The home page lists coins, not tokens (the user's request of 2026-12-02): BTC, WBTC, cbBTC and
 * BTCB are one "Bitcoin" row, STEEM and Steem Power one "Steem" row, USDC on every network one
 * row. Pure: no I/O.
 *
 * A token joins a coin by its symbol AND by its price: an official wrapped or bridged token trades
 * at the coin's price, a lookalike does not (and is usually unpriced or flagged as spam). Tokens of
 * no listed coin are grouped by symbol and name, under the same price check.
 */
interface CoinDefinition {
  readonly key: string;
  readonly name: string;
  readonly symbol: string;
  /** Symbols (upper case) of the coin and of its official wrapped or bridged tokens. */
  readonly symbols: readonly string[];
}

const COINS: readonly CoinDefinition[] = [
  { key: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', symbols: ['BTC', 'WBTC', 'CBBTC', 'BTCB', 'BTC.B', 'TBTC'] },
  { key: 'ethereum', name: 'Ethereum', symbol: 'ETH', symbols: ['ETH', 'WETH'] },
  { key: 'solana', name: 'Solana', symbol: 'SOL', symbols: ['SOL', 'WSOL'] },
  // Steem/Hive Power is shown in STEEM/HIVE (SP/HP) and priced as such.
  { key: 'steem', name: 'Steem', symbol: 'STEEM', symbols: ['STEEM', 'SP'] },
  { key: 'hive', name: 'Hive', symbol: 'HIVE', symbols: ['HIVE', 'HP'] },
  { key: 'usd-coin', name: 'USD Coin', symbol: 'USDC', symbols: ['USDC', 'USDC.E', 'USDBC'] },
  { key: 'tether', name: 'Tether', symbol: 'USDT', symbols: ['USDT', 'USDT0', 'USD₮0', 'USDT.E'] },
  { key: 'dai', name: 'Dai', symbol: 'DAI', symbols: ['DAI', 'DAI.E'] },
  { key: 'bnb', name: 'BNB', symbol: 'BNB', symbols: ['BNB', 'WBNB'] },
  { key: 'polygon', name: 'Polygon', symbol: 'POL', symbols: ['POL', 'WPOL', 'MATIC', 'WMATIC'] },
  { key: 'avalanche', name: 'Avalanche', symbol: 'AVAX', symbols: ['AVAX', 'WAVAX'] },
  { key: 'tron', name: 'TRON', symbol: 'TRX', symbols: ['TRX', 'WTRX'] },
  { key: 'toncoin', name: 'Toncoin', symbol: 'TON', symbols: ['TON'] },
];

/** A token priced outside this band around the coin's price is not that coin. */
const LOW = decimal('0.95');
const HIGH = decimal('1.05');

function withinTolerance(price: DecimalString, reference: DecimalString): boolean {
  const ratio = divideDecimals(price, reference, 6);
  return ratio !== undefined && compareDecimals(ratio, LOW) >= 0 && compareDecimals(ratio, HIGH) <= 0;
}

const byValue = (a: AssetHolding, b: AssetHolding): number =>
  compareDecimals(decimal(b.valueUsd ?? '0'), decimal(a.valueUsd ?? '0'));

function groupKey(asset: AssetHolding): string {
  const symbol = (asset.symbol ?? '').toUpperCase();
  const coin = COINS.find((c) => c.symbols.includes(symbol));
  if (coin) return coin.key;
  // Spam, unpriced or nameless tokens stay on their own.
  if (asset.spam || asset.priceUsd === null || symbol === '') return asset.assetId;
  return `token:${symbol}|${(asset.name ?? '').toLowerCase()}`;
}

/** Splits a group by price: members far from the largest holding's price become rows of their own. */
function splitByPrice(members: AssetHolding[]): AssetHolding[][] {
  const sorted = members.toSorted(byValue);
  const reference = sorted.find((m) => m.priceUsd !== null && !m.spam)?.priceUsd ?? null;
  if (reference === null) return [sorted];
  const kept: AssetHolding[] = [];
  const apart: AssetHolding[][] = [];
  for (const m of sorted) {
    // Spam and unpriced lookalikes never join a priced coin.
    const same = !m.spam && m.priceUsd !== null && withinTolerance(decimal(m.priceUsd), decimal(reference));
    if (same) kept.push(m);
    else apart.push([m]);
  }
  return [kept, ...apart];
}

function toCoin(key: string, members: AssetHolding[]): CoinHolding {
  const [top] = members;
  const definition = COINS.find((c) => c.key === key);
  const values = members.flatMap((m) => (m.valueUsd === null ? [] : [decimal(m.valueUsd)]));
  return {
    key,
    name: definition?.name ?? top?.name ?? top?.symbol ?? '?',
    symbol: definition?.symbol ?? top?.symbol ?? null,
    logoUrl:
      members.find((m) => m.logoUrl !== null && (m.symbol ?? '').toUpperCase() === definition?.symbol)?.logoUrl ??
      top?.logoUrl ??
      null,
    spam: members.every((m) => m.spam),
    amount: sumDecimals(members.map((m) => decimal(m.amount))),
    priceUsd: top?.priceUsd ?? null,
    valueUsd: values.length === 0 ? null : sumDecimals(values),
    assetIds: members.map((m) => m.assetId),
    chainIds: [...new Set(members.map((m) => m.chainId))],
  };
}

/** Coins of the listed assets, highest value first; each keeps its assets for the detail page. */
export function groupCoins(assets: readonly AssetHolding[]): CoinHolding[] {
  const groups = Map.groupBy(assets, groupKey);
  const coins: CoinHolding[] = [];
  for (const [key, members] of groups) {
    const [kept, ...apart] = splitByPrice(members);
    if (kept && kept.length > 0) coins.push(toCoin(key, kept));
    for (const single of apart) {
      const [asset] = single;
      if (asset) coins.push(toCoin(asset.assetId, single));
    }
  }
  return coins.toSorted((a, b) => compareDecimals(decimal(b.valueUsd ?? '0'), decimal(a.valueUsd ?? '0')));
}
