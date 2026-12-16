import type { VenuePositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { steadyMinHeight } from './use-steady-height.ts';
import { perpNote, perpValue, walletTotal } from './wallet-value.ts';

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
});
