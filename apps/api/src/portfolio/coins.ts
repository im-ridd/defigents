import type { AssetHolding, CoinHolding } from '@defigents/api-contract';
import { COINS, coinOfSymbol, compareDecimals, decimal, sameCoinPrice, sumDecimals } from '@defigents/core';

/**
 * The home page lists coins, not tokens (the user's request of 2026-12-02): BTC, WBTC, cbBTC and
 * BTCB are one "Bitcoin" row, STEEM and Steem Power one "Steem" row, USDC on every network one
 * row. Pure: no I/O.
 *
 * A token joins a coin by its symbol AND by its price: an official wrapped or bridged token trades
 * at the coin's price, a lookalike does not (and is usually unpriced or flagged as spam). Tokens of
 * no listed coin are grouped by symbol and name, under the same price check. The coins and the
 * price rule live in core, shared with the yield suggestions (ADR 0020).
 */

const byValue = (a: AssetHolding, b: AssetHolding): number =>
  compareDecimals(decimal(b.valueUsd ?? '0'), decimal(a.valueUsd ?? '0'));

function groupKey(asset: AssetHolding): string {
  const coin = coinOfSymbol(asset.symbol);
  if (coin) return coin.key;
  const symbol = (asset.symbol ?? '').toUpperCase();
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
    const same = !m.spam && m.priceUsd !== null && sameCoinPrice(decimal(m.priceUsd), decimal(reference));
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
