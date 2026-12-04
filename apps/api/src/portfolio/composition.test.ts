import type { CoinHolding } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { categoryOf, composition, LISTED_COINS } from './composition.ts';

const coin = (key: string, symbol: string, price: string, value: string, spam = false): CoinHolding => ({
  key,
  name: symbol,
  symbol,
  logoUrl: null,
  spam,
  amount: '1',
  priceUsd: price,
  valueUsd: value,
  change24hUsd: null,
  change24hPct: null,
  assetIds: [],
  chainIds: [],
});

describe('composition', () => {
  it('weighs coins, kinds and places, and the share at work in Earn', () => {
    const result = composition({
      totalUsd: decimal('1000'),
      coins: [
        coin('bitcoin', 'BTC', '90000', '500'),
        coin('usd-coin', 'USDC', '1', '200'),
        coin('ethereum', 'ETH', '3000', '150'),
        coin('token:STETH|steth', 'stETH', '3010', '50'),
        coin('steem', 'STEEM', '0.05', '100'),
        coin('token:SCAM|scam', 'SCAM', '1', '999', true),
      ],
      wallets: [
        { family: 'eip155', valueUsd: decimal('600') },
        { family: 'cex', valueUsd: decimal('300') },
        { family: 'manual', valueUsd: decimal('100') },
      ],
      earningUsd: decimal('250'),
    });
    expect(result.coins.map((c) => [c.key, c.share])).toEqual([
      ['bitcoin', '50'],
      ['usd-coin', '20'],
      ['ethereum', '15'],
      ['steem', '10'],
      ['token:STETH|steth', '5'],
    ]);
    expect(result.others).toBeNull();
    // stETH follows Ether; spam counts for nothing.
    expect(result.categories).toEqual([
      { category: 'stablecoins', valueUsd: '200', share: '20' },
      { category: 'bitcoin', valueUsd: '500', share: '50' },
      { category: 'ethereum', valueUsd: '200', share: '20' },
      { category: 'other', valueUsd: '100', share: '10' },
    ]);
    expect(result.places.map((p) => [p.place, p.share])).toEqual([
      ['wallets', '60'],
      ['exchanges', '30'],
      ['manual', '10'],
    ]);
    expect(result.earning).toEqual({ valueUsd: '250', share: '25' });
    // 1 ÷ (0.5² + 0.2² + 0.15² + 0.1² + 0.05²) = 1 ÷ 0.325.
    expect(result.concentration).toEqual({ top1: '50', top5: '100', effectiveCoins: '3.08' });
  });

  it('lists the largest coins and adds up the rest', () => {
    const coins = Array.from({ length: LISTED_COINS + 3 }, (_, i) => coin(`c${String(i)}`, `C${String(i)}`, '1', '10'));
    const result = composition({ totalUsd: decimal('110'), coins, wallets: [], earningUsd: decimal('0') });
    expect(result.coins).toHaveLength(LISTED_COINS);
    expect(result.others).toEqual({ count: 3, valueUsd: '30', share: '27.27' });
  });

  it('has nothing to weigh in an empty portfolio', () => {
    const result = composition({ totalUsd: decimal('0'), coins: [], wallets: [], earningUsd: decimal('0') });
    expect(result.concentration).toEqual({ top1: '0', top5: '0', effectiveCoins: '0' });
  });
});

describe('categoryOf', () => {
  it('counts tokens named with USD trading at a dollar as stablecoins, lookalikes not', () => {
    expect(categoryOf(coin('x', 'aArbUSDCn', '1', '1'), {})).toBe('stablecoins');
    expect(categoryOf(coin('x', 'USDFAKE', '0.2', '1'), {})).toBe('other');
    expect(categoryOf(coin('x', 'LBTC', '89500', '1'), { bitcoin: decimal('90000') })).toBe('bitcoin');
  });
});
