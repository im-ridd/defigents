import type { VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { steadyMinHeight } from './use-steady-height.ts';
import {
  fundedFirst,
  perpProfits,
  perpProfitUsd,
  perpSummary,
  perpValue,
  walletTotal,
  withVenues,
} from './wallet-value.ts';

const position: VenuePositionView = {
  market: 'venue:hyperliquid/perp:BTC',
  side: 'short',
  size: '0.002',
  entryPrice: '44000',
  value: '88',
  unrealizedPnl: '0.42',
  leverage: '10',
  liquidationPrice: '48000',
};

describe('wallet value', () => {
  it('counts the perp side and the USDC on the spot side of the account', () => {
    expect(perpValue({ equity: '40.5', spotUsdc: '2' })).toBe(42.5);
  });

  it('adds the perp account to the wallet once both are known', () => {
    expect(walletTotal('100', 42.5)).toBe('142.5');
    expect(walletTotal('100', null)).toBe('100');
    expect(walletTotal('100', undefined)).toBeNull();
    expect(walletTotal(undefined, 42.5)).toBeNull();
  });

  const base = { equity: '40', spotUsdc: '0', positions: [], trading: 'enabled' as const };
  const on = (venue: string, data?: Parameters<typeof perpSummary>[0][number]['account']['data'], error?: unknown) => ({
    venue,
    account: { data, error },
  });

  it('says what a perp account holds', () => {
    const one = (over: object) => perpSummary([on('Hyperliquid', { ...base, ...over })]);
    expect(one({ positions: [position] })).toEqual({ value: 40, text: '1 position', pnl: 0.42 });
    expect(one({ positions: [position, position] }).text).toBe('2 positions');
    expect(one({})).toEqual({ value: 40, text: 'No positions', pnl: null });
    expect(one({ trading: 'not-enabled' }).text).toBe('Trading off');
    expect(one({ equity: '0' }).text).toBe('Not funded yet');
  });

  it('adds up the accounts on several venues', () => {
    const hyperliquid = on('Hyperliquid', { ...base, positions: [position] });
    const pacifica = on('Pacifica', { ...base, equity: '15', trading: 'not-enabled', positions: [position] });
    expect(perpSummary([hyperliquid, pacifica])).toEqual({ value: 55, text: '2 positions', pnl: 0.84 });
    const unfunded = on('Pacifica', { ...base, equity: '0', trading: 'not-enabled' });
    expect(perpSummary([on('Hyperliquid', base), unfunded]).text).toBe('No positions');
  });

  it('waits for an account being read and names one that cannot be', () => {
    const hyperliquid = on('Hyperliquid', { ...base, positions: [position] });
    expect(perpSummary([hyperliquid, on('Pacifica')])).toEqual({ value: undefined, text: 'Reading…', pnl: null });
    const down = on('Pacifica', undefined, new Error('down'));
    expect(perpSummary([hyperliquid, down])).toEqual({ value: 40, text: 'Pacifica not read', pnl: null });
    expect(perpSummary([down])).toEqual({ value: null, text: 'Not read', pnl: null });
  });

  it('adds up the profits that are known', () => {
    expect(perpProfits([1.5, null, -0.5])).toBe(1);
    expect(perpProfits([null])).toBeNull();
    expect(perpProfits([1.5, undefined])).toBeUndefined();
  });
});

describe('the exchanges to pick from', () => {
  it('puts the accounts with funds first, and keeps the given order otherwise', () => {
    const venue = (name: string, value: number | null | undefined) => ({ name, summary: { value } });
    const venues = [venue('A', 0), venue('B', 12), venue('C', undefined), venue('D', null), venue('E', 90)];
    expect(fundedFirst(venues).map((v) => v.name)).toEqual(['B', 'E', 'A', 'C', 'D']);
  });
});

describe('steady height', () => {
  it('keeps the tallest height seen, between a floor and a screen', () => {
    expect(steadyMinHeight(512.3)).toBe('max(20rem, min(513px, calc(100svh - 7rem)))');
  });

  it('adds the venue accounts to the value of the wallets of Agents (3-10f)', () => {
    const at = '2026-12-16T22:00:00.000Z';
    expect(withVenues({ totalUsd: '100.1', venues: [] })).toBe('100.1');
    expect(
      withVenues({
        totalUsd: '100.1',
        venues: [
          { managedWalletId: 'a', venue: 'venue:hyperliquid', valueUsd: '20.2', at },
          { managedWalletId: 'b', venue: 'venue:hyperliquid', valueUsd: '0.7', at },
        ],
      }),
    ).toBe('121');
  });

  it('makes the perp profit of the closed positions and the open ones, once both are read', () => {
    const history = {
      data: { totals: { count: 1, wins: 1, pnl: '0.42', fees: '0.09', funding: '0', net: '0.33' } },
      error: undefined,
    };
    const account = { data: { positions: [position] }, error: undefined };
    expect(perpProfitUsd(history, account)).toBeCloseTo(0.75, 10);
    expect(perpProfitUsd({ data: undefined, error: undefined }, account)).toBeUndefined();
    expect(perpProfitUsd({ data: undefined, error: new Error('down') }, account)).toBeNull();
  });
});
