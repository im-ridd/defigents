import { decimal, type ProtocolInfo } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { exploreCampaigns, explorePools, protocolSlug, referencePrice, type ExploreInput } from './yield-explore.ts';
import type { CampaignOffer, YieldOffer } from './yield-offers.ts';

const ARB = 'eip155:42161';
const BASE = 'eip155:8453';
const ETHEREUM = 'eip155:1';
const token = (chain: string, n: number): string => `${chain}/erc20:0x${String(n).padStart(40, '0')}`;

const offer = (
  project: string,
  chainId: string,
  tokens: readonly (readonly [symbol: string, price: string])[],
  apy: string,
  over: Partial<YieldOffer> = {},
): YieldOffer => ({
  poolId: `${project}|${chainId}|${apy}`,
  chainId,
  project,
  symbol: tokens.map(([symbol]) => symbol).join('-'),
  underlying: tokens.map((_, i) => token(chainId, i + 1)),
  underlyingSymbols: tokens.map(([symbol]) => symbol),
  underlyingPrices: tokens.map(([, price]) => decimal(price)),
  tvlUsd: decimal('50000000'),
  apy: decimal(apy),
  apyBase: decimal(apy),
  apyReward: null,
  stablecoin: false,
  ilRisk: false,
  poolMeta: null,
  apyMean30d: null,
  apyDays: 400,
  outlier: false,
  rewardSymbols: [],
  url: null,
  depositUrl: null,
  ...over,
});

const facts = (slug: string, over: Partial<ProtocolInfo> = {}): [string, ProtocolInfo] => [
  slug,
  {
    slug,
    name: slug.toUpperCase(),
    category: 'Lending',
    tvlUsd: decimal('500000000'),
    tvlChange7d: decimal('0'),
    listedAt: new Date('2023-01-01T00:00:00Z'),
    audits: 2,
    url: null,
    lastHack: null,
    ...over,
  },
];

const input = (offers: YieldOffer[], over: Partial<ExploreInput> = {}): ExploreInput => ({
  offers,
  chainNames: new Map([
    [ARB, 'Arbitrum One'],
    [BASE, 'Base'],
    [ETHEREUM, 'Ethereum'],
  ]),
  protocols: new Map([facts('euler-v2'), facts('new-lend', { listedAt: new Date('2026-10-01T00:00:00Z') })]),
  preferences: new Map(),
  now: new Date('2026-12-03T00:00:00Z'),
  kind: 'stablecoins',
  risk: 'all',
  limit: 30,
  ...over,
});

const stable = (project: string, chainId: string, apy: string, over: Partial<YieldOffer> = {}): YieldOffer =>
  offer(project, chainId, [['USDC', '1']], apy, { stablecoin: true, ...over });

describe('explorePools', () => {
  it('lists the best dollar pools on every network, steady rate first, whatever the wallets hold', () => {
    const { pools, networks } = explorePools(
      input([
        stable('aave-v3', ARB, '5'),
        stable('euler-v2', BASE, '7'),
        // 30% today, 6% on average: ranked at 6.
        stable('compound-v3', ETHEREUM, '30', { apyMean30d: decimal('6') }),
        // A depegged "stablecoin" is not a dollar.
        offer('morpho-v1', BASE, [['USDX', '0.9']], '20', { stablecoin: true }),
      ]),
    );
    expect(pools.map((p) => [p.protocol, p.chainName, p.apy])).toEqual([
      ['euler-v2', 'Base', '7'],
      ['compound-v3', 'Ethereum', '30'],
      ['aave-v3', 'Arbitrum One', '5'],
    ]);
    expect(pools[1]?.rateNotes[0]).toMatch(/Rate jumped/);
    expect(networks.map((n) => n.name)).toEqual(['Arbitrum One', 'Base', 'Ethereum']);
  });

  it('finds a coin by symbol and by the price the pools agree on', () => {
    const offers = [
      offer('lido', ETHEREUM, [['ETH', '3000']], '2.6'),
      offer('aave-v3', ARB, [['WETH', '3010']], '1.9'),
      // A lookalike far from the price of the others.
      offer('euler-v2', BASE, [['WETH', '15']], '9'),
    ];
    expect(referencePrice(offers, 'ethereum')).toBe('3000');
    const { pools } = explorePools(input(offers, { kind: 'ethereum' }));
    expect(pools.map((p) => [p.protocol, p.tokenSymbol, p.mechanism])).toEqual([
      ['lido', 'ETH', 'staking'],
      ['aave-v3', 'WETH', 'lending'],
    ]);
  });

  it('filters by network, mechanism and the risk accepted, keeping the networks of the kind', () => {
    const offers = [stable('aave-v3', ARB, '5'), stable('euler-v2', BASE, '7'), stable('new-lend', BASE, '9')];
    expect(explorePools(input(offers)).pools.map((p) => [p.protocol, p.tier])).toEqual([
      ['new-lend', 'emerging'],
      ['euler-v2', 'established'],
      ['aave-v3', 'blue-chip'],
    ]);
    expect(explorePools(input(offers, { risk: 'established' })).pools.map((p) => p.protocol)).toEqual([
      'euler-v2',
      'aave-v3',
    ]);
    expect(explorePools(input(offers, { risk: 'blue-chip' })).pools.map((p) => p.protocol)).toEqual(['aave-v3']);
    const base = explorePools(input(offers, { chainId: BASE }));
    expect(base.pools.map((p) => p.protocol)).toEqual(['new-lend', 'euler-v2']);
    expect(base.networks.map((n) => n.chainId)).toEqual([ARB, BASE]);
    expect(explorePools(input(offers, { mechanism: 'staking' })).pools).toEqual([]);
  });

  it('shows at most two pools per protocol, leaves out hidden protocols, and stops at the limit', () => {
    const offers = [
      stable('aave-v3', ARB, '6'),
      stable('aave-v3', BASE, '5'),
      stable('aave-v3', ETHEREUM, '4'),
      stable('euler-v2', BASE, '3'),
      stable('compound-v3', BASE, '2'),
    ];
    expect(explorePools(input(offers)).pools.map((p) => [p.protocol, p.chainId])).toEqual([
      ['aave-v3', ARB],
      ['aave-v3', BASE],
      ['euler-v2', BASE],
      ['compound-v3', BASE],
    ]);
    const hidden = explorePools(input(offers, { preferences: new Map([['aave-v3', 'hidden']]), limit: 1 }));
    expect(hidden.pools.map((p) => p.protocol)).toEqual(['euler-v2']);
  });

  describe('wider search (block 3g)', () => {
    it("counts a coin's family: LBTC and SolvBTC are BTC; a cheap BTC lookalike is not", () => {
      const offers = [
        offer('aave-v3', ETHEREUM, [['WBTC', '52000']], '0.6'),
        offer('lombard-lbtc', ETHEREUM, [['LBTC', '51900']], '1.2'),
        offer('euler-v2', BASE, [['SOLVBTC', '51800']], '0.9'),
        offer('compound-v3', BASE, [['BTCX', '3']], '20'),
      ];
      const protocols = new Map([facts('euler-v2'), facts('lombard-lbtc', { category: 'Restaked BTC' })]);
      const { pools } = explorePools(input(offers, { kind: 'bitcoin', protocols }));
      expect(pools.map((p) => [p.protocol, p.tokenSymbol, p.mechanism])).toEqual([
        ['lombard-lbtc', 'LBTC', 'staking'],
        ['euler-v2', 'SOLVBTC', 'lending'],
        ['aave-v3', 'WBTC', 'lending'],
      ]);
    });

    it('sorts by deposits when asked, and lists every token of a pool', () => {
      const offers = [stable('aave-v3', ARB, '5', { tvlUsd: decimal('900000000') }), stable('euler-v2', BASE, '7')];
      expect(explorePools(input(offers, { sort: 'tvl' })).pools.map((p) => p.protocol)).toEqual([
        'aave-v3',
        'euler-v2',
      ]);
      const farm = offer(
        'uniswap-v3',
        ETHEREUM,
        [
          ['USDC', '1'],
          ['WETH', '3000'],
        ],
        '12',
        { ilRisk: true, stablecoin: false },
      );
      expect(explorePools(input([farm], { kind: 'ethereum', priceRisk: true })).pools[0]?.poolTokens).toEqual([
        'USDC',
        'WETH',
      ]);
    });

    it('takes a search for a coin of the tabs (WBTC, ETH) as that coin, its family included', () => {
      const offers = [
        offer('aave-v3', ETHEREUM, [['WBTC', '52000']], '0.6'),
        offer('lombard-lbtc', ETHEREUM, [['LBTC', '51900']], '1.2'),
      ];
      const protocols = new Map([facts('lombard-lbtc', { category: 'Restaked BTC' })]);
      expect(explorePools(input(offers, { symbol: 'wbtc', protocols })).pools.map((p) => p.tokenSymbol)).toEqual([
        'LBTC',
        'WBTC',
      ]);
    });

    it('finds any token by symbol, near the price most pools give it', () => {
      const offers = [
        offer('aave-v3', ARB, [['CAKE', '2']], '3'),
        offer('euler-v2', BASE, [['CAKE', '2.02']], '4'),
        offer('compound-v3', ETHEREUM, [['CAKE', '0.001']], '30'),
      ];
      expect(explorePools(input(offers, { symbol: 'cake' })).pools.map((p) => p.protocol)).toEqual([
        'euler-v2',
        'aave-v3',
      ]);
      expect(explorePools(input(offers, { symbol: 'NOPE' })).pools).toEqual([]);
    });

    it('shows farms with impermanent loss and smaller pools only when asked, with the warning', () => {
      const farm = offer(
        'uniswap-v3',
        ETHEREUM,
        [
          ['USDC', '1'],
          ['WETH', '3000'],
        ],
        '12',
        { ilRisk: true, stablecoin: false },
      );
      const small = stable('aave-v3', ARB, '6', { tvlUsd: decimal('3000000') });
      expect(explorePools(input([farm, small], { kind: 'ethereum' })).pools).toEqual([]);
      const wide = explorePools(
        input([farm, small], { kind: 'ethereum', priceRisk: true, minTvlUsd: decimal('1000000') }),
      );
      expect(wide.pools.map((p) => [p.protocol, p.warnings[0]?.startsWith('Impermanent loss')])).toEqual([
        ['uniswap-v3', true],
      ]);
      const stables = explorePools(input([small], { minTvlUsd: decimal('1000000') }));
      expect(stables.pools.map((p) => p.protocol)).toEqual(['aave-v3']);
    });
  });

  describe('incentive campaigns (block 3h)', () => {
    const campaign = (
      id: string,
      protocol: string | null,
      apr: string,
      over: Partial<CampaignOffer> = {},
    ): CampaignOffer => ({
      id,
      chainId: ETHEREUM,
      name: `Supply USDC on ${protocol ?? 'something'}`,
      action: 'lend',
      protocol,
      protocolName: protocol,
      depositSymbols: ['USDC', 'AUSDC'],
      depositPrices: [decimal('1'), decimal('1.01')],
      tvlUsd: decimal('50000000'),
      apr: decimal(apr),
      nativeApr: decimal('4'),
      rewardSymbols: ['ARB'],
      endsAt: new Date('2026-12-31T00:00:00Z'),
      url: 'https://app.example.org',
      ...over,
    });
    const protocols = new Map([
      facts('euler-v2'),
      facts('morpho-blue'),
      facts('morpho-v0', { tvlUsd: decimal('20000000') }),
    ]);

    it("finds DefiLlama's slug of a campaign's protocol, the largest of that name", () => {
      expect(protocolSlug('morpho', protocols)).toBe('morpho-blue');
      expect(protocolSlug('Euler V2', protocols)).toBe('euler-v2');
      expect(protocolSlug('panoptic', protocols)).toBeUndefined();
    });

    it('shows campaigns for the coins asked, best reward first, with the tier of their protocol', () => {
      const shown = exploreCampaigns(input([], { protocols }), [
        campaign('a', 'morpho', '3'),
        campaign('b', 'panoptic', '9'),
        campaign('c', 'euler', '5', { depositSymbols: ['WETH'], depositPrices: [decimal('3000')] }),
      ]);
      expect(shown.map((c) => [c.id, c.protocolName, c.tier, c.tokenSymbol, c.endsAt])).toEqual([
        ['b', 'panoptic', 'emerging', 'USDC', '2026-12-31T00:00:00.000Z'],
        ['a', 'Morpho', 'blue-chip', 'USDC', '2026-12-31T00:00:00.000Z'],
      ]);
      expect(shown[0]?.warnings[0]).toMatch(/^Not assessed/);
    });

    it('leaves out hidden protocols, liquidity pools without the price-risk switch, and riskier tiers when asked', () => {
      const all = [campaign('a', 'morpho', '3'), campaign('p', 'euler', '7', { action: 'pool' })];
      const hidden = new Map([['morpho-blue', 'hidden' as const]]);
      expect(exploreCampaigns(input([], { protocols, preferences: hidden }), all)).toEqual([]);
      const withPools = exploreCampaigns(input([], { protocols, priceRisk: true }), all);
      expect(withPools.map((c) => c.id)).toEqual(['p', 'a']);
      expect(withPools[0]?.warnings[0]).toMatch(/^Impermanent loss/);
      expect(
        exploreCampaigns(input([], { protocols, risk: 'blue-chip', priceRisk: true }), all).map((c) => c.id),
      ).toEqual(['a']);
    });
  });
});
