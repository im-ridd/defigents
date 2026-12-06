import type { CoinPositioningView, MarketCoinView, MarketSignalView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { betWords, coinItems, sortCoins } from './coins.ts';

const market = (coin: string, volume: string, funding: string | null): MarketCoinView => ({
  asset: `perp:${coin}`,
  symbol: coin,
  logoUrl: null,
  coin,
  price: '1',
  change24h: null,
  volume24hUsd: volume,
  openInterestUsd: null,
  openInterestChange24h: null,
  funding: { hyperliquid: funding, binance: null, bybit: null },
  crowd: null,
  smartMoney: null,
});

const held = (coin: string, netUsd: string): CoinPositioningView => ({
  asset: `perp:${coin}`,
  symbol: coin,
  logoUrl: null,
  top: { longs: 3, shorts: 1, longUsd: '300', shortUsd: '100', netUsd, change24h: null, change7d: null },
  followed: null,
});

const signal = (coin: string): MarketSignalView => ({ kind: 'crowd-long', coin, direction: 'down', facts: {} });

describe('coins of Smart Money', () => {
  const items = coinItems(
    [market('BTC', '900', '0.1'), market('ETH', '500', '-0.6'), market('HYPE', '300', null)],
    [held('ETH', '-50000'), held('BTC', '20000'), held('FARTCOIN', '90000')],
    [signal('ETH'), signal('ETH'), signal('HYPE')],
  );

  it('joins the market and the positioning, the most traded first', () => {
    expect(items.map((i) => [i.coin, i.market !== null, i.positioning !== null, i.signals.length])).toEqual([
      ['BTC', true, true, 0],
      ['ETH', true, true, 2],
      ['HYPE', true, false, 1],
      ['FARTCOIN', false, true, 0],
    ]);
  });

  it('sorts by each measure, largest first and missing figures last', () => {
    const order = (sort: Parameters<typeof sortCoins>[1]): string[] => sortCoins(items, sort).map((i) => i.coin);
    expect(order('traded')).toEqual(['BTC', 'ETH', 'HYPE', 'FARTCOIN']);
    expect(order('bets')).toEqual(['FARTCOIN', 'ETH', 'BTC', 'HYPE']);
    expect(order('funding')).toEqual(['ETH', 'BTC', 'HYPE', 'FARTCOIN']);
    expect(order('signals')).toEqual(['ETH', 'HYPE', 'BTC', 'FARTCOIN']);
  });

  it('says which side the best traders take, by money', () => {
    expect(betWords({ longs: 2, shorts: 10, longUsd: '200', shortUsd: '800' })).toEqual({
      side: 'short',
      text: '80% short · 12 traders',
    });
    expect(betWords({ longs: 1, shorts: 0, longUsd: '50', shortUsd: '0' })?.text).toBe('100% long · 1 trader');
    expect(betWords(null)).toBeUndefined();
  });
});
