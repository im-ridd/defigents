import type { CoinPositioningView, MarketCoinView, MarketSignalView } from '@defigents/api-contract';

/**
 * The Coins tab of Smart Money (SM-2e): the market's figures and the best traders' positioning of
 * each coin in one list, read from the two answers already there. Display only.
 */

export interface CoinItem {
  readonly asset: string;
  /** The Hyperliquid coin: `BTC`, `kPEPE`. */
  readonly coin: string;
  readonly logoUrl: string | null;
  /** Null for a coin held by the best traders outside the most traded. */
  readonly market: MarketCoinView | null;
  /** Null when neither the best traders nor the followed wallets hold it. */
  readonly positioning: CoinPositioningView | null;
  /** The rules firing on it now. */
  readonly signals: readonly MarketSignalView[];
}

/** The most traded coins first (the market's order), then the other coins the best traders hold. */
export function coinItems(
  market: readonly MarketCoinView[],
  positioning: readonly CoinPositioningView[],
  signals: readonly MarketSignalView[],
): CoinItem[] {
  const held = new Map(positioning.map((p) => [p.asset, p]));
  const traded = new Set(market.map((m) => m.asset));
  const item = (
    asset: string,
    coin: string,
    logoUrl: string | null,
    m: MarketCoinView | null,
    p: CoinPositioningView | null,
  ): CoinItem => ({
    asset,
    coin,
    logoUrl,
    market: m,
    positioning: p,
    signals: signals.filter((s) => s.coin === coin),
  });
  return [
    ...market.map((m) => item(m.asset, m.coin, m.logoUrl, m, held.get(m.asset) ?? null)),
    ...positioning
      .filter((p) => !traded.has(p.asset))
      .map((p) => item(p.asset, p.symbol ?? p.asset, p.logoUrl, null, p)),
  ];
}

const betSize = (item: CoinItem): number | null => {
  const net = item.positioning?.top?.netUsd;
  return net === undefined ? null : Math.abs(Number(net));
};

/**
 * Biggest bets first: where the best traders have the most money on one side, long or short
 * (net, long minus short). Coins none of them holds go last; ties keep the market's order.
 */
export function byBets(items: readonly CoinItem[]): CoinItem[] {
  return items.toSorted((a, b) => {
    const x = betSize(a);
    const y = betSize(b);
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0);
    return y - x;
  });
}

/**
 * The best traders' side on a coin in words, by money: "80% short" when most of it is short,
 * with how many of them hold it. Undefined when none does.
 */
export function betWords(
  top: { longs: number; shorts: number; longUsd: string; shortUsd: string } | null | undefined,
): { side: 'long' | 'short'; text: string } | undefined {
  if (!top) return undefined;
  const long = Number(top.longUsd);
  const total = long + Number(top.shortUsd);
  if (total <= 0) return undefined;
  const longShare = Math.round((long / total) * 100);
  const side = longShare >= 50 ? 'long' : 'short';
  const share = side === 'long' ? longShare : 100 - longShare;
  const traders = top.longs + top.shorts;
  return {
    side,
    text: [`${String(share)}% ${side}`, `${String(traders)} ${traders === 1 ? 'trader' : 'traders'}`].join(' · '),
  };
}
