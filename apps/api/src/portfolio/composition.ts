import type { CoinCategory, CoinHolding, CompositionResponse, HoldingPlace } from '@defigents/api-contract';
import {
  coinOfSymbol,
  compareDecimals,
  decimal,
  divideDecimals,
  inFamilyOf,
  multiplyDecimals,
  pricedAsDollar,
  roundDecimal,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';

/**
 * How the portfolio is made (Fase 4b, block 4b-1): the weight of each coin, of each kind of coin
 * and of each place, the share at work in Earn, and how concentrated it is. Pure: no I/O.
 */
export interface CompositionInput {
  readonly totalUsd: DecimalString;
  /** The coins as the home page lists them, priced (spam and unpriced ones count for nothing). */
  readonly coins: readonly CoinHolding[];
  /** Value of each wallet, with its family (`cex` exchanges, `manual` entries, the rest on chain). */
  readonly wallets: readonly { family: string; valueUsd: DecimalString }[];
  /** Value of the Earn positions. */
  readonly earningUsd: DecimalString;
}

/** Coins listed one by one; the rest are "others". */
export const LISTED_COINS = 8;

const ZERO = decimal('0');
const HUNDRED = decimal('100');

/** A share of the total in percent, two decimals; 0 without a total. */
export function shareOf(value: DecimalString, total: DecimalString): DecimalString {
  const ratio = divideDecimals(value, total, 8);
  return ratio === undefined ? ZERO : roundDecimal(multiplyDecimals(ratio, HUNDRED), 2);
}

const part = (value: DecimalString, total: DecimalString) => ({
  valueUsd: roundDecimal(value, 2),
  share: shareOf(value, total),
});

const valueOfCoin = (coin: CoinHolding): DecimalString =>
  coin.spam || coin.valueUsd === null ? ZERO : decimal(coin.valueUsd);

/** The coin's price where the portfolio holds it, for the families of tokens (LBTC, stETH...). */
function referencePrice(coins: readonly CoinHolding[], key: string): DecimalString | undefined {
  const price = coins.find((c) => c.key === key)?.priceUsd;
  return price === null || price === undefined ? undefined : decimal(price);
}

/**
 * What kind of coin: a dollar stablecoin (listed as one, or a token named with USD that trades at a
 * dollar, such as an Aave USDC), Bitcoin and the tokens that follow it, Ether and its tokens.
 */
export function categoryOf(
  coin: CoinHolding,
  references: { readonly bitcoin?: DecimalString | undefined; readonly ethereum?: DecimalString | undefined },
): CoinCategory {
  const listed = coinOfSymbol(coin.symbol);
  if (listed?.usdStable === true) return 'stablecoins';
  const price = coin.priceUsd === null ? undefined : decimal(coin.priceUsd);
  if (price !== undefined && (coin.symbol ?? '').toUpperCase().includes('USD') && pricedAsDollar(price)) {
    return 'stablecoins';
  }
  for (const family of ['bitcoin', 'ethereum'] as const) {
    if (coin.key === family) return family;
    const reference = references[family];
    if (price !== undefined && reference !== undefined && inFamilyOf(family, coin.symbol, price, reference)) {
      return family;
    }
  }
  return 'other';
}

const PLACES: Readonly<Record<string, HoldingPlace>> = { cex: 'exchanges', manual: 'manual' };
const CATEGORY_ORDER: readonly CoinCategory[] = ['stablecoins', 'bitcoin', 'ethereum', 'other'];
const PLACE_ORDER: readonly HoldingPlace[] = ['wallets', 'exchanges', 'manual'];

/** Value per key, in a fixed order, the empty ones left out. */
function grouped<K extends string>(
  order: readonly K[],
  items: readonly { key: K; value: DecimalString }[],
  total: DecimalString,
): (ReturnType<typeof part> & { key: K })[] {
  return order.flatMap((key) => {
    const value = sumDecimals(items.filter((i) => i.key === key).map((i) => i.value));
    return compareDecimals(value, ZERO) > 0 ? [{ key, ...part(value, total) }] : [];
  });
}

export function composition(input: CompositionInput): CompositionResponse {
  const total = decimal(input.totalUsd);
  const coins = input.coins
    .map((coin) => ({ coin, value: valueOfCoin(coin) }))
    .filter((c) => compareDecimals(c.value, ZERO) > 0)
    .toSorted((a, b) => compareDecimals(b.value, a.value));
  const listed = coins.slice(0, LISTED_COINS);
  const rest = coins.slice(LISTED_COINS);
  const restValue = sumDecimals(rest.map((c) => c.value));
  const references = {
    bitcoin: referencePrice(input.coins, 'bitcoin'),
    ethereum: referencePrice(input.coins, 'ethereum'),
  };
  // Concentration from the coins' shares as fractions: 1 ÷ Σ share² is the "effective" count.
  const squares = sumDecimals(
    coins.map((c) => {
      const fraction = divideDecimals(c.value, total, 8) ?? ZERO;
      return multiplyDecimals(fraction, fraction);
    }),
  );
  const effective = divideDecimals(decimal('1'), squares, 8);
  const topShare = (n: number): DecimalString => shareOf(sumDecimals(coins.slice(0, n).map((c) => c.value)), total);
  return {
    totalUsd: roundDecimal(total, 2),
    coins: listed.map(({ coin, value }) => ({
      key: coin.key,
      name: coin.name,
      symbol: coin.symbol,
      logoUrl: coin.logoUrl,
      ...part(value, total),
    })),
    others: rest.length === 0 ? null : { count: rest.length, ...part(restValue, total) },
    categories: grouped(
      CATEGORY_ORDER,
      coins.map(({ coin, value }) => ({ key: categoryOf(coin, references), value })),
      total,
    ).map(({ key, ...p }) => ({ category: key, ...p })),
    places: grouped(
      PLACE_ORDER,
      input.wallets.map((w) => ({ key: PLACES[w.family] ?? 'wallets', value: decimal(w.valueUsd) })),
      total,
    ).map(({ key, ...p }) => ({ place: key, ...p })),
    earning: part(compareDecimals(decimal(input.earningUsd), total) > 0 ? total : decimal(input.earningUsd), total),
    concentration: {
      top1: topShare(1),
      top5: topShare(5),
      effectiveCoins: effective === undefined ? ZERO : roundDecimal(effective, 2),
    },
  };
}
