import { describe, expect, it } from 'vitest';
import {
  curveChange,
  curvePoints,
  fractionPercent,
  groupMoves,
  moveTitle,
  moveTone,
  noPerpAccount,
  plainPercent,
} from './smart-money.ts';
import type { TraderMove } from '@defigents/api-contract';

describe('smart money words', () => {
  it('writes fractions as percentages', () => {
    expect(fractionPercent('0.125')).toBe('+12.5%');
    expect(fractionPercent('-0.031')).toBe('−3.1%');
    expect(fractionPercent(null)).toBe('');
    expect(plainPercent('0.1')).toBe('10%');
    expect(plainPercent(null)).toBe('—');
  });

  it('names a move by what it did', () => {
    expect(moveTitle({ kind: 'open', side: 'long', quantity: '1' })).toBe('Opened long');
    expect(moveTitle({ kind: 'flip', side: 'short', quantity: '1' })).toBe('Flipped to short');
    expect(moveTitle({ kind: 'swap', side: null, quantity: '-2500' })).toBe('Sold');
    expect(moveTitle({ kind: 'swap', side: null, quantity: '10' })).toBe('Bought');
    expect(moveTitle({ kind: 'send', side: null, quantity: '-1' })).toBe('Sent');
    expect(moveTone({ kind: 'close', quantity: '1' })).toBe('down');
    expect(moveTone({ kind: 'receive', quantity: '1' })).toBe('up');
  });

  it('turns a curve into chart points and its change', () => {
    const perp = {
      accountValue: '0',
      positions: [],
      curves: {
        day: [],
        week: [
          [0, '100', '0'],
          [86_400_000, '150', '40'],
        ] as [number, string, string][],
        month: [],
        allTime: [],
      },
      updatedAt: '2026-12-05T00:00:00.000Z',
      live: true,
    };
    const pnl = curvePoints(perp, 'week', 'pnl');
    expect(pnl).toEqual([
      { ts: '1970-01-01T00:00:00.000Z', value: '0' },
      { ts: '1970-01-02T00:00:00.000Z', value: '40' },
    ]);
    expect(curveChange(pnl)).toBe(40);
    expect(curveChange([])).toBeNull();
    expect(noPerpAccount(perp)).toBe(true);
    expect(noPerpAccount(null)).toBe(false);
  });
});

describe('grouping moves', () => {
  const move = (ts: string, over: Partial<TraderMove> = {}): TraderMove => ({
    ts,
    followedId: '00000000-0000-4000-8000-000000000001',
    address: '0x0000000000000000000000000000000000000001',
    label: 'Whale',
    source: 'venue:hyperliquid',
    sourceName: 'Hyperliquid',
    kind: 'reduce',
    asset: 'LIT',
    symbol: 'LIT',
    logoUrl: null,
    side: 'short',
    quantity: '5000',
    price: '2',
    valueUsd: '10000',
    realizedPnl: '-400',
    hash: null,
    approximate: false,
    ...over,
  });

  it('adds up the fills of one order', () => {
    const groups = groupMoves([
      move('2026-12-05T10:10:00.000Z'),
      move('2026-12-05T10:05:00.000Z', { realizedPnl: null }),
      move('2026-12-05T10:00:00.000Z', { approximate: true }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      count: 3,
      since: '2026-12-05T10:00:00.000Z',
      quantity: '15000',
      valueUsd: '30000',
      realizedPnl: '-800',
      approximate: true,
    });
    expect(groups[0]?.move.ts).toBe('2026-12-05T10:10:00.000Z');
  });

  it('keeps apart other assets, kinds, wallets and fills far in time', () => {
    const groups = groupMoves([
      move('2026-12-05T10:10:00.000Z', { kind: 'close' }),
      move('2026-12-05T10:09:00.000Z'),
      move('2026-12-05T10:08:00.000Z', { asset: 'BTC' }),
      move('2026-12-05T10:07:00.000Z', { followedId: '00000000-0000-4000-8000-000000000002' }),
      move('2026-12-05T10:06:00.000Z'),
      move('2026-12-05T09:00:00.000Z'),
    ]);
    expect(groups.map((g) => g.count)).toEqual([1, 1, 1, 1, 1, 1]);
  });
});
