import type { EarnSource, PositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { byEcosystem, delegationsOf, ecosystemOf, isSmall, positionsOf } from './earn-view.ts';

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

  it('puts positions in the tab of their mechanism and hides crumbs', () => {
    const pool = position({
      kind: 'liquidity',
      chainId: 'eip155:137',
      lines: [{ role: 'supplied', assetId: 'x', symbol: 'SAND', amount: '1', valueUsd: '0.04', apy: null }],
    });
    expect(positionsOf('liquidity', [pool, position({})])).toEqual([pool]);
    expect(positionsOf('delegation', [pool, position({})])).toEqual([]);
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
});
