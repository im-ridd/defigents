import type { PositionView } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { lineYields, positionApy, positionValue, weightedApy, type PoolYield } from './position-yield.ts';

const BASE = 'eip155:8453';
const USDC = `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`;
const WETH = `${BASE}/erc20:0x4200000000000000000000000000000000000006`;

const pool = (project: string, underlying: string[], apy: string, tvl = '10000000'): PoolYield => ({
  chainId: BASE,
  project,
  underlying,
  tvlUsd: decimal(tvl),
  apy: decimal(apy),
});

const position = (over: Partial<PositionView>): PositionView => ({
  walletId: 'w',
  walletLabel: 'Main',
  chainId: BASE,
  chainName: 'Base',
  key: 'k',
  kind: 'lending',
  protocol: 'aave-v3',
  label: 'Aave V3',
  lines: [],
  entries: [],
  next: null,
  health: null,
  valueUsd: '0',
  apy: null,
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...over,
});

const line = (role: PositionView['lines'][number]['role'], assetId: string, valueUsd: string) => ({
  role,
  assetId,
  symbol: null,
  amount: '1',
  valueUsd,
  apy: null,
});

describe('position yields', () => {
  it('gives a supplied line the APY of the biggest pool of its protocol and token', () => {
    const lending = position({ lines: [line('supplied', USDC, '1000'), line('borrowed', WETH, '400')] });
    const pools = [
      pool('aave-v3', [USDC], '4.5'),
      pool('aave-v3', [USDC], '9', '100'),
      pool('compound-v3', [USDC], '6'),
    ];
    const yields = lineYields(lending, pools);
    expect(yields).toEqual(['4.5', null]);
    expect(positionValue(lending.lines)).toBe('600');
    expect(positionApy(lending, yields)).toBe('4.5');
  });

  it('gives a liquidity position the pool holding all its tokens', () => {
    const lp = position({
      kind: 'liquidity',
      protocol: 'uniswap-v3',
      lines: [line('supplied', USDC, '50'), line('supplied', WETH, '50')],
    });
    const yields = lineYields(lp, [pool('uniswap-v3', [WETH], '30'), pool('Uniswap V3', [USDC, WETH], '12')]);
    expect(yields).toEqual(['12', '12']);
  });

  it('spreads paid delegations over the whole power owned', () => {
    const power = position({
      kind: 'staking',
      lines: [line('staked', 'steem:x/nai:000000037', '1000'), line('delegated-out', 'steem:x/nai:000000037', '900')],
      entries: [
        { name: 'cur8', assetId: 'steem:x/nai:000000037', symbol: 'SP', amount: '1', valueUsd: '900', apr: '10' },
      ],
    });
    expect(positionApy(power, lineYields(power, []))).toBe('9');
    expect(positionValue(power.lines)).toBe('1000');
  });

  it('weighs returns by value', () => {
    expect(
      weightedApy([
        { valueUsd: decimal('100'), apy: decimal('10') },
        { valueUsd: decimal('300'), apy: decimal('2') },
      ]),
    ).toBe('4');
    expect(weightedApy([])).toBeNull();
  });
});
