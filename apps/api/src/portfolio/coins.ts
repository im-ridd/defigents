import type { AssetHolding, CoinHolding } from '@defigents/api-contract';
import {
  addDecimals,
  COINS,
  coinOfSymbol,
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  sameCoinPrice,
  sameListedCoinPrice,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';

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

const isPriced = (m: AssetHolding): boolean => !m.spam && m.priceUsd !== null;

/**
 * The price the group is measured against: a listed coin's own (ETH for WETH, from the coin's
 * feed), otherwise the largest priced holding's.
 */
function referencePrice(key: string, sorted: readonly AssetHolding[]): string | null {
  const own = COINS.find((c) => c.key === key)?.symbol;
  const coin = sorted.find((m) => isPriced(m) && (m.symbol ?? '').toUpperCase() === own);
  return (coin ?? sorted.find(isPriced))?.priceUsd ?? null;
}

/**
 * Splits a group by price: the members near the reference price stay together; the others join
 * the first apart group near their own price, so a lagging feed makes one more row, not one row
 * per network. Spam and unpriced lookalikes never join a priced coin.
 */
function splitByPrice(key: string, members: AssetHolding[]): AssetHolding[][] {
  const sorted = members.toSorted(byValue);
  const reference = referencePrice(key, sorted);
  if (reference === null) return [sorted];
  const listed = COINS.some((c) => c.key === key);
  const near = (price: string, to: string): boolean =>
    listed ? sameListedCoinPrice(decimal(price), decimal(to)) : sameCoinPrice(decimal(price), decimal(to));
  const kept: AssetHolding[] = [];
  const apart: AssetHolding[][] = [];
  for (const m of sorted) {
    if (m.priceUsd === null || m.spam) apart.push([m]);
    else if (near(m.priceUsd, reference)) kept.push(m);
    else joinApart(apart, m, m.priceUsd, near);
  }
  return [kept, ...apart];
}

/** Adds a priced member to the first apart group of priced members near its price, or a new one. */
function joinApart(
  apart: AssetHolding[][],
  member: AssetHolding,
  price: string,
  near: (price: string, to: string) => boolean,
): void {
  const group = apart.find((g) => {
    const first = g[0];
    return first !== undefined && isPriced(first) && near(price, first.priceUsd ?? '0');
  });
  if (group) group.push(member);
  else apart.push([member]);
}

/**
 * The day's change of a coin: the sum of its members' changes, and in percent of the value a day
 * ago (value now minus the change). Members without yesterday's price leave it out.
 */
function dayChange(members: readonly AssetHolding[]): { usd: DecimalString | null; pct: DecimalString | null } {
  const counted = members.filter((m) => m.change24hUsd !== null && m.valueUsd !== null);
  if (counted.length === 0) return { usd: null, pct: null };
  const usd = sumDecimals(counted.map((m) => decimal(m.change24hUsd ?? '0')));
  const before = addDecimals(sumDecimals(counted.map((m) => decimal(m.valueUsd ?? '0'))), negate(usd));
  const share = divideDecimals(usd, before, 8);
  return { usd, pct: share === undefined ? null : roundDecimal(multiplyDecimals(share, decimal('100')), 2) };
}

function negate(value: DecimalString): DecimalString {
  return decimal(value.startsWith('-') ? value.slice(1) : `-${value}`);
}

function toCoin(key: string, members: AssetHolding[]): CoinHolding {
  const [top] = members;
  const definition = COINS.find((c) => c.key === key);
  const values = members.flatMap((m) => (m.valueUsd === null ? [] : [decimal(m.valueUsd)]));
  const change = dayChange(members);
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
    change24hUsd: change.usd,
    change24hPct: change.pct,
    assetIds: members.map((m) => m.assetId),
    chainIds: [...new Set(members.map((m) => m.chainId))],
  };
}

/** Coins of the listed assets, highest value first; each keeps its assets for the detail page. */
export function groupCoins(assets: readonly AssetHolding[]): CoinHolding[] {
  const groups = Map.groupBy(assets, groupKey);
  const coins: CoinHolding[] = [];
  for (const [key, members] of groups) {
    const [kept, ...apart] = splitByPrice(key, members);
    if (kept && kept.length > 0) coins.push(toCoin(key, kept));
    for (const group of apart) {
      const [first] = group;
      if (first) coins.push(toCoin(first.assetId, group));
    }
  }
  return coins.toSorted((a, b) => compareDecimals(decimal(b.valueUsd ?? '0'), decimal(a.valueUsd ?? '0')));
}
