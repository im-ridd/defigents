import type { AssetHolding, PositionView } from '@defigents/api-contract';
import { decimal, type ProtocolInfo } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { groupCoins } from './coins.ts';
import type { YieldOffer } from './yield-offers.ts';
import { suggestYields, type SuggestionInput } from './yield-suggestions.ts';

const ARB = 'eip155:42161';
const BASE = 'eip155:8453';
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const USDC = `${ARB}/erc20:0xaf88d065e77c8cc2239327c5edb3a432268e5831`;
const USDT = `${ARB}/erc20:0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9`;
const BASE_USDC = `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`;
const USDE = `${BASE}/erc20:0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34`;
const ETH = 'eip155:1/slip44:60';
const ARB_ETH = `${ARB}/slip44:60`;
const ARB_WETH = `${ARB}/erc20:0x82af49447d8a07e3bd95bd0d56f35241523fbab1`;
const SOL = `${SOLANA}/slip44:501`;
const WSOL = `${SOLANA}/token:So11111111111111111111111111111111111111112`;
const STEEM = 'steem:00000000000000000000000000000000';

const holding = (
  assetId: string,
  chainId: string,
  symbol: string,
  valueUsd: string,
  over: Partial<AssetHolding> = {},
): AssetHolding => ({
  assetId,
  chainId,
  symbol,
  name: null,
  logoUrl: null,
  spam: false,
  amount: '1',
  decimals: 18,
  priceUsd: valueUsd,
  valueUsd,
  change24hUsd: null,
  wallets: [],
  ...over,
});

const offer = (
  project: string,
  chainId: string,
  tokens: readonly (readonly [asset: string, symbol: string | null, price: string | null])[],
  apy: string,
  over: Partial<YieldOffer> = {},
): YieldOffer => ({
  poolId: `${project}|${chainId}|${tokens.map(([asset]) => asset).join(',')}`,
  chainId,
  project,
  symbol: 'POOL',
  underlying: tokens.map(([asset]) => asset),
  underlyingSymbols: tokens.map(([, symbol]) => symbol),
  underlyingPrices: tokens.map(([, , price]) => (price === null ? null : decimal(price))),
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
  url: `https://defillama.com/yields/pool/${project}`,
  depositUrl: null,
  ...over,
});

const names = new Map([
  [ARB, 'Arbitrum One'],
  [BASE, 'Base'],
  ['eip155:1', 'Ethereum'],
  [SOLANA, 'Solana'],
  [STEEM, 'Steem'],
]);

const NOW = new Date('2026-12-03T00:00:00Z');

function input(
  holdings: AssetHolding[],
  offers: YieldOffer[],
  positions: PositionView[] = [],
  extra: Partial<Pick<SuggestionInput, 'protocols' | 'preferences'>> = {},
): SuggestionInput {
  return {
    holdings,
    coins: groupCoins(holdings),
    offers,
    positions,
    chainNames: names,
    protocols: new Map(),
    preferences: new Map(),
    now: NOW,
    ...extra,
  };
}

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

describe('suggestYields', () => {
  it('suggests the best pools of known protocols for each coin held, with what a year would bring', () => {
    const suggestions = suggestYields(
      input(
        [holding(USDC, ARB, 'USDC', '1000'), holding(ETH, 'eip155:1', 'ETH', '4000')],
        [
          offer('aave-v3', ARB, [[USDC, 'USDC', '1']], '5'),
          offer('compound-v3', ARB, [[USDC, 'USDC', '1']], '6'),
          offer('fluid-lending', ARB, [[USDC, 'USDC', '1']], '4'),
          offer('unknown-farm', ARB, [[USDC, 'USDC', '1']], '40'),
          offer('lido', 'eip155:1', [[ETH, 'ETH', '4000']], '2.5'),
        ],
      ),
    );
    expect(suggestions.map((s) => [s.protocol, s.mechanism, s.distance, s.apy, s.yearlyUsd])).toEqual([
      ['lido', 'staking', 'same-network', '2.5', '100'],
      ['compound-v3', 'lending', 'same-network', '6', '60'],
      ['aave-v3', 'lending', 'same-network', '5', '50'],
    ]);
    expect(suggestions[0]).toMatchObject({ chainName: 'Ethereum', protocolName: 'Lido', heldUsd: '4000' });
  });

  it('recognises the wrapped coin on the same network: wSOL for SOL, WETH for ETH', () => {
    const suggestions = suggestYields(
      input(
        [holding(SOL, SOLANA, 'SOL', '200', { priceUsd: '200' }), holding(ARB_ETH, ARB, 'ETH', '4000')],
        [
          offer('jito-liquid-staking', SOLANA, [[WSOL, 'SOL', '201']], '6'),
          offer('aave-v3', ARB, [[ARB_WETH, 'WETH', '3990']], '2'),
          // A lookalike priced far from the coin is not the coin.
          offer('compound-v3', ARB, [[`${ARB}/erc20:0xfake`, 'WETH', '12']], '3'),
        ],
      ),
    );
    expect(suggestions.map((s) => [s.protocol, s.distance, s.tokenSymbol, s.yearlyUsd])).toEqual([
      ['aave-v3', 'same-network', 'WETH', '80'],
      ['jito-liquid-staking', 'same-network', 'SOL', '12'],
    ]);
  });

  it('suggests the same coin on another network and similar dollar stablecoins, measured on all of it', () => {
    const suggestions = suggestYields(
      input(
        [
          holding(USDC, ARB, 'USDC', '600', { priceUsd: '1', amount: '600' }),
          holding(`${SOLANA}/token:usdc`, SOLANA, 'USDC', '400', { priceUsd: '1', amount: '400' }),
        ],
        [
          offer('aave-v3', ARB, [[USDC, 'USDC', '1']], '3'),
          offer('morpho-blue', BASE, [[BASE_USDC, 'USDC', '1.0001']], '7'),
          offer('aave-v3', BASE, [[USDE, 'USDE', '0.999']], '9', { stablecoin: true }),
          // Not marked as stablecoin, or not at a dollar: not similar.
          offer('sparklend', BASE, [[`${BASE}/erc20:0xa`, 'XUSD', '1']], '12'),
          offer('fluid-lending', BASE, [[`${BASE}/erc20:0xb`, 'YUSD', '0.9']], '11', { stablecoin: true }),
        ],
      ),
    );
    expect(suggestions.map((s) => [s.protocol, s.chainName, s.distance, s.heldUsd, s.yearlyUsd])).toEqual([
      ['aave-v3', 'Base', 'similar-coin', '1000', '90'],
      ['morpho-blue', 'Base', 'other-network', '1000', '70'],
      ['aave-v3', 'Arbitrum One', 'same-network', '600', '18'],
    ]);
    expect(suggestions[1]?.heldChainNames).toEqual(['Arbitrum One', 'Solana']);
  });

  it('suggests a bridge or a swap only where it pays more than nearby, and never a rate near zero', () => {
    const suggestions = suggestYields(
      input(
        [holding(USDC, ARB, 'USDC', '1000', { priceUsd: '1', amount: '1000' })],
        [
          offer('aave-v3', ARB, [[USDC, 'USDC', '1']], '5'),
          offer('morpho-blue', BASE, [[BASE_USDC, 'USDC', '1']], '4'),
          offer('aave-v3', BASE, [[USDE, 'USDE', '1']], '4.5', { stablecoin: true }),
          offer('fluid-lending', BASE, [[BASE_USDC, 'USDC', '1']], '6'),
          offer('compound-v3', ARB, [[USDC, 'USDC', '1']], '0.3'),
        ],
      ),
    );
    expect(suggestions.map((s) => [s.protocol, s.distance])).toEqual([
      ['fluid-lending', 'other-network'],
      ['aave-v3', 'same-network'],
    ]);
  });

  it('treats a network with only dust of the coin as another network', () => {
    const suggestions = suggestYields(
      input(
        [
          holding(USDC, ARB, 'USDC', '1000', { priceUsd: '1', amount: '1000' }),
          holding(BASE_USDC, BASE, 'USDC', '2', { priceUsd: '1', amount: '2' }),
        ],
        [offer('morpho-blue', BASE, [[BASE_USDC, 'USDC', '1']], '7')],
      ),
    );
    expect(suggestions.map((s) => [s.distance, s.heldUsd, s.heldChainNames])).toEqual([
      ['other-network', '1002', ['Arbitrum One']],
    ]);
  });

  it('never takes an unlisted token to another network by its symbol', () => {
    const token = `${ARB}/erc20:0xabc`;
    const suggestions = suggestYields(
      input(
        [holding(token, ARB, 'ABC', '1000')],
        [
          offer('aave-v3', BASE, [[`${BASE}/erc20:0xabc`, 'ABC', '1000']], '5'),
          offer('aave-v3', ARB, [[token, 'ABC', '1000']], '4'),
        ],
      ),
    );
    expect(suggestions.map((s) => [s.chainName, s.distance])).toEqual([['Arbitrum One', 'same-network']]);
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
    const suggestions = suggestYields(
      input(
        [
          holding(USDC, ARB, 'USDC', '1000'),
          holding(`${ARB}/erc20:0xdust`, ARB, 'DUST', '5'),
          holding(`${ARB}/erc20:0xbad`, ARB, 'BAD', '500', { spam: true }),
        ],
        [
          offer('aave-v3', ARB, [[USDC, 'USDC', '1']], '5'),
          offer('compound-v3', ARB, [[USDC, 'USDC', '1']], '6', { tvlUsd: decimal('2000000') }),
          offer('morpho-blue', ARB, [[USDC, 'USDC', '1']], '80'),
          offer(
            'uniswap-v3',
            ARB,
            [
              [USDC, 'USDC', '1'],
              [ARB_ETH, 'ETH', '4000'],
            ],
            '20',
            { ilRisk: true },
          ),
          offer(
            'curve-dex',
            ARB,
            [
              [USDC, 'USDC', '1'],
              [USDT, 'USDT', '1'],
            ],
            '3',
          ),
          offer('aave-v3', ARB, [[`${ARB}/erc20:0xdust`, 'DUST', '5']], '4'),
          offer('aave-v3', ARB, [[`${ARB}/erc20:0xbad`, 'BAD', '500']], '4'),
        ],
        [lending],
      ),
    );
    expect(suggestions.map((s) => [s.protocol, s.mechanism, s.assetId])).toEqual([['curve-dex', 'liquidity', USDC]]);
  });

  it('suggests powering up liquid STEEM whatever the TVL of the chain', () => {
    const native = `${STEEM}/slip44:135`;
    const suggestions = suggestYields(
      input(
        [holding(native, STEEM, 'STEEM', '100')],
        [
          offer(
            'steem-power',
            STEEM,
            [
              [`${STEEM}/nai:000000037`, null, null],
              [native, 'STEEM', '100'],
            ],
            '2.46',
            { tvlUsd: decimal('9000000') },
          ),
        ],
      ),
    );
    expect(suggestions.map((s) => [s.protocolName, s.distance, s.yearlyUsd])).toEqual([
      ['Steem Power (power up)', 'same-network', '2.46'],
    ]);
  });

  describe('risk tiers (block 3e-2)', () => {
    const usdc = [holding(USDC, ARB, 'USDC', '1000', { priceUsd: '1', amount: '1000' })];
    const lend = (project: string, apy: string, over: Partial<YieldOffer> = {}): YieldOffer =>
      offer(project, ARB, [[USDC, 'USDC', '1']], apy, over);
    const protocols = new Map([
      facts('euler-v2'),
      facts('new-lend', { listedAt: new Date('2026-09-01T00:00:00Z'), tvlUsd: decimal('40000000') }),
      facts('newer-lend', { listedAt: new Date('2026-10-01T00:00:00Z'), audits: 0 }),
      facts('buidl', { category: 'RWA' }),
    ]);

    it('adds established protocols by the rules and one emerging one, with its warnings', () => {
      const suggestions = suggestYields(
        input(
          usdc,
          [
            lend('aave-v3', '4'),
            lend('euler-v2', '5'),
            lend('new-lend', '9'),
            lend('newer-lend', '8'),
            lend('buidl', '12'),
            lend('fluid-lending', '3'),
          ],
          [],
          { protocols },
        ),
      );
      expect(suggestions.map((s) => [s.protocol, s.tier, s.warnings])).toEqual([
        ['new-lend', 'emerging', ['Listed 3 months ago', 'Only $40M deposited in the protocol']],
        ['euler-v2', 'established', []],
        ['aave-v3', 'blue-chip', []],
      ]);
      expect(suggestions[1]?.protocolName).toBe('EULER-V2');
    });

    it('hides the protocols the workspace hid; a trusted one comes back without warnings', () => {
      const hacked = new Map([
        facts('euler-v2', { lastHack: { at: new Date('2026-06-01T00:00:00Z'), lostUsd: null } }),
      ]);
      const offers = [lend('aave-v3', '4'), lend('euler-v2', '5')];
      const hidden = suggestYields(
        input(usdc, offers, [], { protocols: hacked, preferences: new Map([['aave-v3', 'hidden']]) }),
      );
      expect(hidden).toEqual([]);
      const trusted = suggestYields(
        input(usdc, offers, [], { protocols: hacked, preferences: new Map([['euler-v2', 'trusted']]) }),
      );
      expect(trusted.map((s) => [s.protocol, s.trusted, s.warnings])).toEqual([
        ['euler-v2', true, []],
        ['aave-v3', false, []],
      ]);
    });

    it("treats a pool its own protocol flags for experts as emerging, with the protocol's words", () => {
      const suggestions = suggestYields(
        input(usdc, [lend('sky-lending', '40', { poolMeta: 'Expert Mode' }), lend('aave-v3', '4')]),
      );
      expect(suggestions.map((s) => [s.protocol, s.tier, s.warnings])).toEqual([
        ['sky-lending', 'emerging', ['The protocol flags this pool as "Expert Mode": extra risk']],
        ['aave-v3', 'blue-chip', []],
      ]);
    });
  });

  it('suggests the tokens of the coin family as similar coins: wstETH for ETH, LBTC for BTC (block 3g)', () => {
    const eth = [holding(ARB_ETH, ARB, 'ETH', '3000', { priceUsd: '1500', amount: '2' })];
    const suggestions = suggestYields(
      input(eth, [
        offer('aave-v3', ARB, [[`${ARB}/erc20:0x5979d7b546e38e414f7e9822514be443a4800529`, 'WSTETH', '1800']], '1'),
        // Same mark, price far away: a lookalike.
        offer('compound-v3', ARB, [[`${ARB}/erc20:0x00000000000000000000000000000000000000e7`, 'ETHX2', '3']], '9'),
      ]),
    );
    expect(suggestions.map((s) => [s.protocol, s.distance, s.tokenSymbol])).toEqual([
      ['aave-v3', 'similar-coin', 'WSTETH'],
    ]);
  });

  describe('rate quality (block 3e-3)', () => {
    const usdc = [holding(USDC, ARB, 'USDC', '1000', { priceUsd: '1', amount: '1000' })];
    const lend = (project: string, apy: string, over: Partial<YieldOffer> = {}): YieldOffer =>
      offer(project, ARB, [[USDC, 'USDC', '1']], apy, over);

    it('ranks and values pools on the lower of today and the 30-day average, and says when a rate jumped', () => {
      const suggestions = suggestYields(
        input(usdc, [
          lend('compound-v3', '21.8', { apyMean30d: decimal('7.55') }),
          lend('aave-v3', '9', { apyMean30d: decimal('10') }),
        ]),
      );
      expect(suggestions.map((s) => [s.protocol, s.apy, s.apyMean30d, s.yearlyUsd, s.rateNotes])).toEqual([
        ['aave-v3', '9', '10', '90', []],
        ['compound-v3', '21.8', '7.55', '75.5', ['Rate jumped: 21.8% now, 7.6% on average over 30 days']],
      ]);
    });

    it('leaves out outliers and judges the bounds on the steady rate', () => {
      const suggestions = suggestYields(
        input(usdc, [
          lend('aave-v3', '12', { outlier: true }),
          // 70% today, 20% on average: shown at its average, with the jump written.
          lend('compound-v3', '70', { apyMean30d: decimal('20') }),
          lend('fluid-lending', '4', { apyMean30d: decimal('0.3') }),
        ]),
      );
      expect(suggestions.map((s) => [s.protocol, s.yearlyUsd])).toEqual([['compound-v3', '200']]);
    });

    it('writes a young pool and a rate paid mostly in reward tokens, and links the pool and the protocol', () => {
      const protocols = new Map([
        facts('aave-v3', { url: 'https://aave.com' }),
        // eslint-disable-next-line sonarjs/no-clear-text-protocols -- checks that a plain http link is refused
        facts('compound-v3', { url: 'http://compound.finance' }),
      ]);
      const suggestions = suggestYields(
        input(
          usdc,
          [
            lend('aave-v3', '8', {
              apyBase: decimal('1'),
              apyReward: decimal('7'),
              rewardSymbols: ['ARB'],
              apyDays: 12,
              depositUrl: 'https://app.aave.com/reserve-overview/?underlyingAsset=0xaf88',
            }),
            lend('compound-v3', '5', { url: 'javascript:alert(1)', depositUrl: 'javascript:alert(1)' }),
          ],
          [],
          { protocols },
        ),
      );
      const links = suggestions.map((s) => [
        s.protocol,
        s.rateNotes,
        s.rewardSymbols,
        s.poolUrl,
        s.protocolUrl,
        s.depositUrl,
      ]);
      expect(links).toEqual([
        [
          'aave-v3',
          [
            'New pool: 12 days of rates',
            'Mostly paid in ARB: the rate falls with their price or when the incentives end',
          ],
          ['ARB'],
          'https://defillama.com/yields/pool/aave-v3',
          'https://aave.com',
          'https://app.aave.com/reserve-overview/?underlyingAsset=0xaf88',
        ],
        // Only https links reach the page.
        ['compound-v3', [], [], null, null, null],
      ]);
    });
  });
});
