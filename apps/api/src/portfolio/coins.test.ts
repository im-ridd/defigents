import type { AssetHolding } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { groupCoins } from './coins.ts';

const asset = (over: Partial<AssetHolding> & Pick<AssetHolding, 'assetId' | 'chainId'>): AssetHolding => ({
  symbol: null,
  name: null,
  logoUrl: null,
  spam: false,
  amount: '1',
  decimals: 18,
  priceUsd: '1',
  valueUsd: '1',
  change24hUsd: null,
  wallets: [],
  ...over,
});

const BTC = asset({
  assetId: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
  chainId: 'bip122:000000000019d6689c085ae165831e93',
  symbol: 'BTC',
  logoUrl: 'btc.png',
  amount: '0.5',
  priceUsd: '90000',
  valueUsd: '45000',
});
const WBTC = asset({
  assetId: 'eip155:1/erc20:0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
  chainId: 'eip155:1',
  symbol: 'WBTC',
  amount: '0.1',
  priceUsd: '89900',
  valueUsd: '8990',
});
const STEEM = asset({
  assetId: 'steem:0/slip44:135',
  chainId: 'steem:0',
  symbol: 'STEEM',
  amount: '10',
  priceUsd: '0.2',
  valueUsd: '2',
});
const SP = asset({
  assetId: 'steem:0/nai:000000037',
  chainId: 'steem:0',
  symbol: 'SP',
  amount: '100',
  priceUsd: '0.2',
  valueUsd: '20',
});

describe('groupCoins', () => {
  it('puts a coin and its official wrapped tokens on one row, Power with its coin', () => {
    const coins = groupCoins([BTC, WBTC, STEEM, SP]);
    expect(coins.map((c) => [c.key, c.amount, c.valueUsd, c.assetIds.length])).toEqual([
      ['bitcoin', '0.6', '53990', 2],
      ['steem', '110', '22', 2],
    ]);
    expect(coins[0]).toMatchObject({
      name: 'Bitcoin',
      symbol: 'BTC',
      logoUrl: 'btc.png',
      chainIds: [BTC.chainId, WBTC.chainId],
    });
  });

  it('keeps lookalikes apart: another price, no price or spam', () => {
    const fake = asset({
      assetId: 'eip155:56/erc20:0xfake',
      chainId: 'eip155:56',
      symbol: 'WBTC',
      priceUsd: '0.01',
      valueUsd: '0.01',
    });
    const unpriced = asset({
      assetId: 'eip155:10/erc20:0xnone',
      chainId: 'eip155:10',
      symbol: 'BTC',
      priceUsd: null,
      valueUsd: null,
    });
    const spam = asset({
      assetId: 'eip155:1/erc20:0xspam',
      chainId: 'eip155:1',
      symbol: 'BTC',
      spam: true,
      priceUsd: '90000',
    });
    const coins = groupCoins([BTC, fake, unpriced, spam]);
    expect(coins.find((c) => c.key === 'bitcoin')?.assetIds).toEqual([BTC.assetId]);
    expect(coins.map((c) => c.key)).toEqual(expect.arrayContaining([fake.assetId, unpriced.assetId, spam.assetId]));
  });

  it('keeps a coin on one row when the feed of its wrapped tokens lags in a fast market', () => {
    // Seen 2026-12-04: ETH at 1,390.68 and WETH at 1,324 (Base 1,314), the WETH holding the largest.
    const eth = (chainId: string, valueUsd: string) =>
      asset({ assetId: `${chainId}/slip44:60`, chainId, symbol: 'ETH', priceUsd: '1390.68', valueUsd });
    const weth = (chainId: string, priceUsd: string) =>
      asset({ assetId: `${chainId}/erc20:0xweth`, chainId, symbol: 'WETH', priceUsd, valueUsd: '500' });
    const coins = groupCoins([
      eth('eip155:1', '20'),
      eth('eip155:10', '5'),
      eth('eip155:8453', '3'),
      weth('eip155:42161', '1324.24'),
      weth('eip155:8453', '1314.42'),
    ]);
    expect(coins.map((c) => [c.key, c.assetIds.length])).toEqual([['ethereum', 5]]);
  });

  it('puts the members far from the coin together on one more row, not one row per network', () => {
    const token = (chainId: string, priceUsd: string) =>
      asset({ assetId: `${chainId}/erc20:0xweth`, chainId, symbol: 'WETH', name: 'Wrapped Ether', priceUsd });
    const coins = groupCoins([
      asset({ assetId: 'eip155:1/slip44:60', chainId: 'eip155:1', symbol: 'ETH', priceUsd: '2000', valueUsd: '2' }),
      token('eip155:10', '1500'),
      token('eip155:137', '1510'),
    ]);
    expect(coins.map((c) => [c.name, c.assetIds.length])).toEqual([
      ['Ethereum', 1],
      ['Wrapped Ether', 2],
    ]);
  });

  it('groups other tokens by symbol and name across networks', () => {
    const aave = (chainId: string) =>
      asset({
        assetId: `${chainId}/erc20:0xaave`,
        chainId,
        symbol: 'AAVE',
        name: 'Aave',
        priceUsd: '300',
        valueUsd: '30',
      });
    const coins = groupCoins([aave('eip155:1'), aave('eip155:137')]);
    expect(coins).toHaveLength(1);
    expect(coins[0]).toMatchObject({ key: 'token:AAVE|aave', valueUsd: '60', amount: '2' });
  });
});

describe('day change', () => {
  it('adds up the members and gives the percent of the value a day ago', () => {
    const [coin] = groupCoins([
      asset({ assetId: 'a', chainId: 'c1', symbol: 'ETH', priceUsd: '2200', valueUsd: '2200', change24hUsd: '200' }),
      asset({ assetId: 'b', chainId: 'c2', symbol: 'WETH', priceUsd: '2200', valueUsd: '1100', change24hUsd: '100' }),
    ]);
    // 3300 now, 3000 a day ago: +300, +10%.
    expect(coin).toMatchObject({ change24hUsd: '300', change24hPct: '10' });
  });

  it('shows no change without yesterday prices', () => {
    const [coin] = groupCoins([
      asset({ assetId: 'a', chainId: 'c1', symbol: 'ETH', priceUsd: '2200', valueUsd: '2200' }),
    ]);
    expect(coin).toMatchObject({ change24hUsd: null, change24hPct: null });
  });
});
