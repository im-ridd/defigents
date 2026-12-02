import type { AssetHolding, PositionView } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { suggestYields, type YieldOffer } from './yield-suggestions.ts';

const ARB = 'eip155:42161';
const USDC = `${ARB}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;
const USDT = `${ARB}/erc20:0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9`;
const ETH = 'eip155:1/slip44:60';
const STEEM = 'steem:00000000000000000000000000000000';

const holding = (
  assetId: string,
  chainId: string,
  valueUsd: string,
  over: Partial<AssetHolding> = {},
): AssetHolding => ({
  assetId,
  chainId,
  symbol: 'X',
  name: null,
  logoUrl: null,
  spam: false,
  amount: '1',
  priceUsd: valueUsd,
  valueUsd,
  wallets: [],
  ...over,
});

const offer = (
  project: string,
  chainId: string,
  underlying: string[],
  apy: string,
  over: Partial<YieldOffer> = {},
): YieldOffer => ({
  chainId,
  project,
  symbol: 'POOL',
  underlying,
  tvlUsd: decimal('50000000'),
  apy: decimal(apy),
  apyBase: decimal(apy),
  apyReward: null,
  ilRisk: false,
  ...over,
});

const names = new Map([
  [ARB, 'Arbitrum One'],
  ['eip155:1', 'Ethereum'],
  [STEEM, 'Steem'],
]);

describe('suggestYields', () => {
  it('suggests the best pools of known protocols for each coin held, with what a year would bring', () => {
    const suggestions = suggestYields({
      holdings: [holding(USDC, ARB, '1000'), holding(ETH, 'eip155:1', '4000')],
      offers: [
        offer('aave-v3', ARB, [USDC], '5'),
        offer('compound-v3', ARB, [USDC], '6'),
        offer('fluid-lending', ARB, [USDC], '4'),
        offer('unknown-farm', ARB, [USDC], '40'),
        offer('lido', 'eip155:1', [ETH], '2.5'),
      ],
      positions: [],
      chainNames: names,
    });
    expect(suggestions.map((s) => [s.protocol, s.mechanism, s.apy, s.yearlyUsd])).toEqual([
      ['lido', 'staking', '2.5', '100'],
      ['compound-v3', 'lending', '6', '60'],
      ['aave-v3', 'lending', '5', '50'],
    ]);
    expect(suggestions[0]).toMatchObject({ chainName: 'Ethereum', protocolName: 'Lido', heldUsd: '4000' });
  });

  it('leaves out small pools, wild rates, impermanent loss, dust, spam and what is already used', () => {
    const lending: PositionView = {
      walletId: 'w',
      walletLabel: 'Main',
      chainId: ARB,
      chainName: 'Arbitrum One',
      key: 'aave',
      kind: 'lending',
      protocol: 'aave-v3',
      label: 'Aave V3',
      lines: [{ role: 'supplied', assetId: USDC, symbol: 'USDC', amount: '1', valueUsd: '1', apy: null }],
      entries: [],
      next: null,
      health: null,
      valueUsd: '1',
      apy: null,
      updatedAt: '2026-12-02T00:00:00.000Z',
    };
    const suggestions = suggestYields({
      holdings: [
        holding(USDC, ARB, '1000'),
        holding(USDT, ARB, '5'),
        holding(`${ARB}/erc20:0xbad`, ARB, '500', { spam: true }),
      ],
      offers: [
        offer('aave-v3', ARB, [USDC], '5'),
        offer('compound-v3', ARB, [USDC], '6', { tvlUsd: decimal('2000000') }),
        offer('morpho-blue', ARB, [USDC], '80'),
        offer('uniswap-v3', ARB, [USDC, `${ARB}/slip44:60`], '20', { ilRisk: true }),
        offer('curve-dex', ARB, [USDC, USDT], '3'),
        offer('aave-v3', ARB, [USDT], '4'),
        offer('aave-v3', ARB, [`${ARB}/erc20:0xbad`], '4'),
      ],
      positions: [lending],
      chainNames: names,
    });
    expect(suggestions.map((s) => [s.protocol, s.mechanism, s.assetId])).toEqual([['curve-dex', 'liquidity', USDC]]);
  });

  it('suggests powering up liquid STEEM whatever the TVL of the chain', () => {
    const native = `${STEEM}/slip44:135`;
    const suggestions = suggestYields({
      holdings: [holding(native, STEEM, '100')],
      offers: [offer('steem-power', STEEM, [`${STEEM}/nai:000000037`, native], '2.46', { tvlUsd: decimal('9000000') })],
      positions: [],
      chainNames: names,
    });
    expect(suggestions.map((s) => [s.protocolName, s.yearlyUsd])).toEqual([['Steem Power (power up)', '2.46']]);
  });
});
