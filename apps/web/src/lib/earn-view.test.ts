import type { EarnSource, PositionView, YieldSuggestion } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  bestApy,
  bestRateIdea,
  byEcosystem,
  delegationsOf,
  distinctPools,
  earnPlace,
  earnQuery,
  ecosystemOf,
  firstOf,
  ideasByCoin,
  isSmall,
  positionsOf,
  workingCount,
} from './earn-view.ts';

const STEEM = 'steem:00000000000000000000000000000000';
const SP = `${STEEM}/nai:000000037`;

const position = (over: Partial<PositionView>): PositionView => ({
  walletId: 'w',
  walletLabel: 'Main',
  chainId: STEEM,
  chainName: 'Steem',
  key: 'power',
  kind: 'staking',
  protocol: 'steem-power',
  label: 'Steem Power',
  lines: [{ role: 'staked', assetId: SP, symbol: 'SP', amount: '100', valueUsd: '5', apy: null }],
  entries: [],
  next: null,
  health: null,
  valueUsd: '5',
  apy: null,
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...over,
});

describe('the address of Earn', () => {
  const at = (query: string) => earnPlace(new URLSearchParams(query));

  it('reads the tab and what Positions shows', () => {
    expect(at('')).toEqual({ tab: 'overview', filter: 'all' });
    expect(at('tab=positions&type=lending')).toEqual({ tab: 'positions', filter: 'lending' });
    expect(at('tab=airdrops')).toEqual({ tab: 'airdrops', filter: 'all' });
    expect(at('tab=nope&type=nope')).toEqual({ tab: 'overview', filter: 'all' });
  });

  it('keeps the links to the former tabs working', () => {
    expect(at('tab=staking')).toEqual({ tab: 'positions', filter: 'staking' });
    expect(at('tab=liquidity&wallet=w')).toEqual({ tab: 'positions', filter: 'liquidity' });
    expect(at('tab=explore')).toEqual({ tab: 'ideas', filter: 'all' });
  });

  it('writes what it reads, leaving the wallet picked', () => {
    const query = earnQuery('?wallet=w&tab=lending', { tab: 'positions', filter: 'delegation' });
    expect(query).toBe('wallet=w&tab=positions&type=delegation');
    expect(at(query)).toEqual({ tab: 'positions', filter: 'delegation' });
    expect(earnQuery(query, { tab: 'ideas', filter: 'all' })).toBe('wallet=w&tab=ideas');
  });
});

describe('earn view', () => {
  it('groups by ecosystem in a fixed order, Steem and Hive together', () => {
    expect(ecosystemOf('hive:beeab0de000000000000000000000000')).toBe('Steem & Hive');
    expect(ecosystemOf('eip155:8453')).toBe('EVM');
    const groups = byEcosystem([{ chainId: STEEM }, { chainId: 'eip155:1' }, { chainId: 'hive:x' }]);
    expect(groups.map((g) => [g.ecosystem, g.items.length])).toEqual([
      ['EVM', 1],
      ['Steem & Hive', 2],
    ]);
  });

  it('puts positions under their mechanism and hides crumbs', () => {
    const pool = position({
      kind: 'liquidity',
      chainId: 'eip155:137',
      lines: [{ role: 'supplied', assetId: 'x', symbol: 'SAND', amount: '1', valueUsd: '0.04', apy: null }],
    });
    expect(positionsOf('liquidity', [pool, position({})])).toEqual([pool]);
    expect(positionsOf('delegation', [pool, position({})])).toEqual([]);
    expect(workingCount('staking', [pool, position({})])).toBe(1);
    expect(isSmall(pool)).toBe(true);
    expect(isSmall(position({}))).toBe(false);
  });

  it('lists delegations with their yearly return and what the account paid', () => {
    const power = position({
      lines: [
        { role: 'staked', assetId: SP, symbol: 'SP', amount: '100', valueUsd: '5', apy: null },
        { role: 'delegated-out', assetId: SP, symbol: 'SP', amount: '90', valueUsd: '4.5', apy: null },
      ],
      entries: [{ name: 'cur8', assetId: SP, symbol: 'SP', amount: '90', valueUsd: '4.5', apr: '9.2' }],
    });
    expect(workingCount('delegation', [power, position({})])).toBe(1);
    const paid: EarnSource = {
      mechanism: 'delegation',
      chainId: STEEM,
      chainName: 'Steem',
      type: 'delegation',
      counterparty: 'cur8',
      amounts: [],
      valueUsd: '0.03',
    };
    expect(delegationsOf([power], [paid])).toEqual([
      {
        key: `w|${STEEM}|cur8`,
        walletLabel: 'Main',
        chainId: STEEM,
        chainName: 'Steem',
        account: 'cur8',
        amount: '90',
        symbol: 'SP',
        valueUsd: '4.5',
        apr: '9.2',
        earned: paid,
      },
    ]);
  });

  describe('ideas', () => {
    const idea = (coinKey: string, protocol: string, apy: string): YieldSuggestion => ({
      poolId: `${protocol}-pool`,
      logoUrl: null,
      poolTokens: ['USDS'],
      mechanism: 'lending',
      distance: 'similar-coin',
      tier: 'blue-chip',
      trusted: false,
      warnings: [],
      chainId: 'eip155:1',
      chainName: 'Ethereum',
      coinKey,
      symbol: coinKey.toUpperCase(),
      heldAmount: '100',
      heldUsd: '100',
      heldChainNames: ['Ethereum'],
      assetId: 'eip155:1/erc20:0x1',
      tokenSymbol: 'USDS',
      protocol,
      protocolName: protocol,
      poolSymbol: 'POOL',
      apy,
      apyBase: apy,
      apyReward: null,
      apyMean30d: null,
      rewardSymbols: [],
      rateNotes: [],
      tvlUsd: '50000000',
      yearlyUsd: '1',
      poolUrl: null,
      protocolUrl: null,
      depositUrl: null,
    });
    const ideas = [idea('usdc', 'sky', '35'), idea('usdt', 'sky', '35'), idea('usdc', 'aave', '4.5')];

    it('groups the ideas by coin in the order they come, and tells the best rate', () => {
      const groups = ideasByCoin(ideas);
      expect(groups.map((g) => [g.coinKey, g.ideas.map((i) => i.protocol)])).toEqual([
        ['usdc', ['sky', 'aave']],
        ['usdt', ['sky']],
      ]);
      expect(bestApy(ideas)).toBe('35');
      expect(bestApy([])).toBe('0');
    });

    it('picks the best steady rate among coins worth holding, on sound protocols', () => {
      const with_ = (base: YieldSuggestion, over: Partial<YieldSuggestion>): YieldSuggestion => ({ ...base, ...over });
      const big = with_(idea('usdc', 'aave', '4.5'), { heldUsd: '20000', yearlyUsd: '900' });
      const steady = with_(idea('eth', 'lido', '3'), { heldUsd: '5000', yearlyUsd: '150' });
      // A spike today: ranked on its 30-day average.
      const spike = with_(idea('eth', 'spiky', '30'), { apyMean30d: '2', heldUsd: '5000', yearlyUsd: '100' });
      const dust = with_(idea('pepe', 'farm', '40'), { heldUsd: '5', yearlyUsd: '2' });
      const emerging = with_(idea('usdc', 'new', '12'), { tier: 'emerging', heldUsd: '20000' });
      expect(bestRateIdea([big, steady, spike, dust, emerging])?.protocol).toBe('aave');
      expect(bestRateIdea([big, with_(emerging, { trusted: true })])?.protocol).toBe('new');
      // Nothing qualifies: the best rate among all.
      expect(bestRateIdea([dust, with_(idea('doge', 'farm2', '8'), { heldUsd: '1' })])?.protocol).toBe('farm');
      expect(bestRateIdea([])).toBeUndefined();
    });

    it('shows a pool suggested for two coins once', () => {
      expect(distinctPools(ideas).map((i) => [i.coinKey, i.protocol])).toEqual([
        ['usdc', 'sky'],
        ['usdc', 'aave'],
      ]);
    });

    it('cuts a list to its first items unless all are asked for', () => {
      expect(firstOf([1, 2, 3], 2, false)).toEqual({ shown: [1, 2], hidden: 1 });
      expect(firstOf([1, 2, 3], 2, true)).toEqual({ shown: [1, 2, 3], hidden: 0 });
      expect(firstOf([1], 2, false)).toEqual({ shown: [1], hidden: 0 });
    });
  });
});
