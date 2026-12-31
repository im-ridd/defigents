import type { PositionRoleView, PositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import {
  healthTone,
  holdingOf,
  lineLabel,
  loansToWatch,
  rateOf,
  rateTone,
  rewardsOf,
  weakestLoan,
} from './position-view.ts';

type Line = PositionView['lines'][number];

const line = (role: PositionRoleView, symbol: string, amount: string, valueUsd: string, apy: string | null): Line => ({
  role,
  assetId: `x:${symbol}`,
  symbol,
  amount,
  valueUsd,
  apy,
});

const position = (over: Partial<PositionView>): PositionView => ({
  walletId: 'w',
  walletLabel: 'Main',
  chainId: 'eip155:42161',
  chainName: 'Arbitrum One',
  key: 'aave',
  kind: 'lending',
  protocol: 'aave-v3',
  label: 'Aave V3 Lending',
  lines: [line('supplied', 'USDC', '90', '90', '3.35')],
  entries: [],
  next: null,
  health: null,
  valueUsd: '90',
  apy: null,
  updatedAt: '2026-12-02T00:00:00.000Z',
  ...over,
});

describe('a position in words', () => {
  it('shows its own rate, or that of its largest deposit when a loan hides it', () => {
    expect(rateOf(position({ apy: '3.1' }))).toEqual({ value: '3.1', note: 'Yearly return' });
    const loan = position({
      lines: [
        line('supplied', 'WETH', '1', '20', '0.9'),
        line('supplied', 'USDC', '90', '90', '3.35'),
        line('borrowed', 'WBTC', '0.1', '500', '6'),
      ],
    });
    expect(rateOf(loan)).toEqual({ value: '3.35', note: 'On USDC' });
    expect(rateOf({ ...loan, apy: '-1.4' })).toEqual({ value: '-1.4', note: 'After the loan' });
    expect(rateOf(position({ lines: [line('supplied', 'JLP', '1', '4', null)] }))).toBeNull();
  });

  it('says what it holds: an amount, or the coins of a pool', () => {
    expect(holdingOf(position({}))).toBe('90 USDC');
    const pool = [line('supplied', 'SOL', '2', '300', null), line('supplied', 'USDC', '300', '300', null)];
    expect(holdingOf(position({ lines: [...pool, line('unclaimed', 'SOL', '0.1', '15', null)] }))).toBe('SOL + USDC');
    expect(holdingOf(position({ lines: [line('unclaimed', 'SAND', '3', '1', null)] }))).toBe('3 SAND');
    expect(holdingOf(position({ lines: [] }))).toBe('');
  });

  it('names its lines the way the chain or the pool does', () => {
    expect(lineLabel('staked', position({ protocol: 'steem-power' }))).toBe('Own');
    expect(lineLabel('unclaimed', position({ kind: 'liquidity' }))).toBe('To collect');
    expect(lineLabel('unclaimed', position({}))).toBe('Rewards to claim');
  });

  it('lists the rewards to claim, the largest first and without crumbs', () => {
    const rewards = rewardsOf([
      position({ lines: [line('staked', 'ATOM', '10', '80', null), line('unclaimed', 'ATOM', '1', '8', null)] }),
      position({
        label: 'Pool',
        lines: [line('supplied', 'A', '1', '9', null), line('unclaimed', 'A', '2', '18', null)],
      }),
      position({ label: 'Crumb', lines: [line('unclaimed', 'SAND', '0.00001', '0', null)] }),
      position({
        label: 'Nothing',
        lines: [line('staked', 'B', '1', '9', null), line('unclaimed', 'B', '0', '0', null)],
      }),
    ]);
    expect(rewards.map((r) => [r.position, r.amount])).toEqual([
      ['Pool', '2 A'],
      ['Aave V3 Lending', '1 ATOM'],
    ]);
  });

  it('finds the loan closest to its liquidation', () => {
    const health = (factor: string | null) => ({ factor, collateralUsd: '100', debtUsd: '10' });
    const loans = [
      position({ label: 'Safe', health: health('6.8') }),
      position({ label: 'Near', health: health('1.32') }),
      position({ label: 'No debt', health: health(null) }),
    ];
    expect(weakestLoan(loans)).toEqual({ label: 'Near', factor: '1.32' });
    expect(weakestLoan([position({})])).toBeUndefined();
    expect(loansToWatch(loans)).toBe(1);
    expect(loansToWatch([position({})])).toBe(0);
  });

  it('keeps colour for what asks for attention', () => {
    expect(['1.05', '1.32', '6.8'].map(healthTone)).toEqual(['text-loss', 'text-warn', 'text-ink']);
    expect(['-1.4', '0', '5'].map(rateTone)).toEqual(['text-loss', 'text-mute', 'text-ink']);
  });
});
