import type { VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { steadyMinHeight } from './use-steady-height.ts';
import { perpNote, perpProfitUsd, perpValue, walletTotal, withVenues } from './wallet-value.ts';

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

  it('says what the perp account holds', () => {
    const base = { equity: '40', spotUsdc: '0', positions: [], trading: 'enabled' as const };
    expect(perpNote({ ...base, positions: [position] })).toEqual({ text: '1 position', pnl: 0.42 });
    expect(perpNote({ ...base, positions: [position, position] }).text).toBe('2 positions');
    expect(perpNote(base)).toEqual({ text: 'No positions', pnl: null });
    expect(perpNote({ ...base, trading: 'not-enabled' }).text).toBe('Trading off');
    expect(perpNote({ ...base, equity: '0' }).text).toBe('Not funded yet');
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
