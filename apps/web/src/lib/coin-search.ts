import type { CoinHolding } from '@defigents/api-contract';

/** A coin matches a search by its name or symbol, case and spaces around aside; an empty search matches all. */
export function matchesCoin(coin: Pick<CoinHolding, 'name' | 'symbol'>, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  if (wanted === '') return true;
  return coin.name.toLowerCase().includes(wanted) || (coin.symbol ?? '').toLowerCase().includes(wanted);
}
