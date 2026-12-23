import type { PositionView } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import {
  delegationYield,
  lineYields,
  positionApy,
  positionValue,
  totalYield,
  weightedApy,
  type PoolYield,
} from './position-yield.ts';

const BASE = 'eip155:8453';
const USDC = `${BASE}/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913`;
const WETH = `${BASE}/erc20:0x4200000000000000000000000000000000000006`;

const pool = (project: string, underlying: string[], apy: string, tvl = '10000000'): PoolYield => ({
  chainId: BASE,
  project,
  underlying,
  tvlUsd: decimal(tvl),
  apy: decimal(apy),
  apyBorrow: null,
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
  });

  describe('with a loan', () => {
    const loans = (project: string, asset: string, apyBorrow: string | null, tvl = '10000000'): PoolYield => ({
      ...pool(project, [asset], '1', tvl),
      apyBorrow: apyBorrow === null ? null : decimal(apyBorrow),
    });
    const aave = position({ lines: [line('supplied', USDC, '1000'), line('borrowed', WETH, '400')] });
    const deposits = pool('aave-v3', [USDC], '4.5');

    it('takes the cost of the loan off what the deposit earns, over what is really owned', () => {
      const yields = lineYields(aave, [deposits, loans('aave-v3', WETH, '2.5'), loans('aave-v3', WETH, '9', '100')]);
      expect(yields).toEqual(['4.5', '2.5']);
      // 45 earned minus 10 paid, on the 600 that are left after the debt.
      expect(positionApy(aave, yields)).toBe('5.83');
    });

    it('can lose: the loan costs more than the deposit earns', () => {
      expect(positionApy(aave, [decimal('0.1'), decimal('10')])).toBe('-6.5');
    });

    it('does not give a return without the cost of the loan, or without a rate on a deposit', () => {
      expect(lineYields(aave, [deposits, loans('aave-v3', WETH, null)])).toEqual(['4.5', null]);
      expect(positionApy(aave, [decimal('4.5'), null])).toBeNull();
      expect(positionApy(aave, [null, decimal('2.5')])).toBeNull();
    });

    it('gives no return when the loan is not covered', () => {
      const alone = position({ lines: [line('borrowed', WETH, '400')] });
      expect(positionApy(alone, [decimal('2.5')])).toBeNull();
    });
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

  it('gives Power the base yield of the chain, and counts paid delegations only in the total', () => {
    const SP = 'steem:x/nai:000000037';
    const power = position({
      chainId: 'steem:x',
      kind: 'staking',
      protocol: 'steem-power',
      lines: [line('staked', SP, '1000'), line('delegated-out', SP, '900')],
      entries: [{ name: 'cur8', assetId: SP, symbol: 'SP', amount: '1', valueUsd: '900', apr: '10' }],
    });
    const chainPool: PoolYield = { ...pool('steem-power', [SP, 'steem:x/slip44:135'], '2.46'), chainId: 'steem:x' };
    const yields = lineYields(power, [chainPool]);
    expect(yields).toEqual(['2.46', null]);
    const shown = { ...power, apy: positionApy(power, yields) };
    expect(shown.apy).toBe('2.46');
    expect(positionValue(power.lines)).toBe('1000');
    // 10% on the 900 delegated is 9% on the 1000 owned, on top of the base yield.
    expect(delegationYield(shown)).toBe('9');
    expect(totalYield(shown)).toBe('11.46');
    expect(totalYield({ ...shown, apy: null })).toBe('9');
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
