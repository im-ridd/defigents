import type { ExchangeRates } from '@defigents/api-contract';
import { BTC_REFERENCE, EUR_REFERENCE, type DecimalString } from '@defigents/core';

/**
 * Dollars per euro and per bitcoin, from the prices of the reference assets (EURC and BTC): the
 * total and the chart can be shown in euros or bitcoin. Pure.
 */
export function ratesOf(prices: ReadonlyMap<string, DecimalString>): ExchangeRates {
  return { eur: prices.get(EUR_REFERENCE) ?? null, btc: prices.get(BTC_REFERENCE) ?? null };
}

/**
 * The rates at each point of a chart: the last price of the reference assets up to the point's
 * bucket, carried forward (bucket -1 is the price carried in from before the window). A point
 * before the first price known has null.
 */
export function rateSeries(
  prices: readonly { assetId: string; usd: DecimalString; bucket: number }[],
  pointBuckets: readonly number[],
): ExchangeRates[] {
  const sorted = prices.toSorted((a, b) => a.bucket - b.bucket);
  const known = new Map<string, DecimalString>();
  let next = 0;
  return pointBuckets.map((bucket) => {
    for (; next < sorted.length && (sorted[next]?.bucket ?? Infinity) <= bucket; next++) {
      const price = sorted[next];
      if (price) known.set(price.assetId, price.usd);
    }
    return ratesOf(known);
  });
}
