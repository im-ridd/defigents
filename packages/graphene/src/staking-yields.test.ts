import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { GrapheneNode } from './accounts.ts';
import { HIVE, STEEM } from './chains.ts';
import { GrapheneStakingYields, vestingApr } from './staking-yields.ts';

/** Public figures of both chains, read from api.steemit.com and api.hive.blog on 2026-12-02. */
const STEEM_GLOBALS = {
  head_block_number: 111_838_959,
  virtual_supply: '627305294.836 STEEM',
  current_supply: '564574766.739 STEEM',
  current_sbd_supply: '6527379.940 SBD',
  total_vesting_fund_steem: '203063267.767 STEEM',
  total_vesting_shares: '326274908943.765612 VESTS',
  vesting_reward_percent: 1500,
};
const HIVE_GLOBALS = {
  head_block_number: 112_177_429,
  virtual_supply: '1538162352.834 HIVE',
  current_supply: '601143937.158 HIVE',
  current_hbd_supply: '31858637.193 HBD',
  total_vesting_fund_hive: '220625199.422 HIVE',
  total_vesting_shares: '353121514963.924160 VESTS',
  vesting_reward_percent: 1500,
};
const HIVE_FUND = {
  name: 'hive.fund',
  balance: '27188938.407 HIVE',
  vesting_shares: '0.000000 VESTS',
  hbd_balance: '23239490.630 HBD',
  savings_hbd_balance: '0.000 HBD',
};

describe('vestingApr', () => {
  it('gives the yield of power alone, close to the growth of the VESTS ratio measured on chain', () => {
    // Measured over the previous month: Steem 2.50%, Hive 3.0%.
    expect(vestingApr(STEEM, STEEM_GLOBALS)).toBe('2.46');
    expect(vestingApr(HIVE, HIVE_GLOBALS, 23_239_490_630n)).toBe('3.08');
    // Counting the Hive treasury's dollars would almost double it.
    expect(vestingApr(HIVE, HIVE_GLOBALS)).toBe('5.54');
  });

  it('stops at the inflation floor and refuses missing figures', () => {
    const late = vestingApr(STEEM, { ...STEEM_GLOBALS, head_block_number: 400_000_000 });
    expect(late).toBe('0.44');
    expect(vestingApr(STEEM, { ...STEEM_GLOBALS, vesting_reward_percent: undefined })).toBeUndefined();
    expect(() => vestingApr(STEEM, { ...STEEM_GLOBALS, virtual_supply: '1.000 HIVE' })).toThrow();
  });
});

describe('GrapheneStakingYields', () => {
  const node = (globals: object, failing = false): GrapheneNode =>
    ({
      service: 'node:test',
      globals: () => (failing ? Promise.reject(new Error('down')) : Promise.resolve(globals)),
      account: (name: string) => Promise.resolve(name === 'hive.fund' ? HIVE_FUND : undefined),
    }) as unknown as GrapheneNode;

  it('lists one power pool per chain, from the first node that answers', async () => {
    const provider = new GrapheneStakingYields({
      chains: [
        { chain: STEEM, nodes: [node(STEEM_GLOBALS, true), node(STEEM_GLOBALS)] },
        { chain: HIVE, nodes: [node(HIVE_GLOBALS)] },
      ],
      nativePrice: (asset) => Promise.resolve(asset === STEEM.native ? decimal('0.1') : undefined),
    });
    const pools = await provider.getPools();
    expect(pools.map((p) => [p.project, p.apy, p.tvlUsd])).toEqual([
      ['steem-power', '2.46', '20306326.78'],
      ['hive-power', '3.08', '0'],
    ]);
    expect(pools[0]?.underlying).toEqual([STEEM.power, STEEM.native]);
  });

  it('fails when no node answers, so the previous reading stays', async () => {
    const provider = new GrapheneStakingYields({
      chains: [{ chain: STEEM, nodes: [node(STEEM_GLOBALS, true)] }],
      nativePrice: () => Promise.resolve(undefined),
    });
    await expect(provider.getPools()).rejects.toThrow('down');
  });
});
