import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { HYPERLIQUID, perpAssetId, perpCoin, traderAddress, type PerpFill } from './model.ts';
import { moveKind, perpMoves } from './moves.ts';

const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const TSLA = perpAssetId(HYPERLIQUID, 'xyz:TSLA');

function fill(over: Partial<PerpFill> & Pick<PerpFill, 'side' | 'size' | 'startPosition'>): PerpFill {
  return {
    asset: BTC,
    time: new Date('2026-12-01T10:00:00Z'),
    price: decimal('100'),
    closedPnl: decimal('0'),
    fee: decimal('0.1'),
    orderId: '1',
    hash: '0xabc',
    taker: true,
    ...over,
  };
}

describe('perp ids', () => {
  it('names HIP-3 markets with a dot and reads them back', () => {
    expect(TSLA).toBe('venue:hyperliquid/perp:xyz.TSLA');
    expect(perpCoin(TSLA)).toBe('xyz:TSLA');
    expect(perpCoin(BTC)).toBe('BTC');
  });

  it('accepts EVM addresses only, in lower case', () => {
    expect(traderAddress(' 0xDFC24B077BC1425AD1DEA75BCB6F8158E10DF303 ')).toBe(
      '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
    );
    expect(() => traderAddress('0x123')).toThrow('invalid trader address');
  });
});

describe('moveKind', () => {
  it.each([
    ['0', '1', 'open'],
    ['0', '-1', 'open'],
    ['1', '0', 'close'],
    ['1', '-2', 'flip'],
    ['-1', '-3', 'increase'],
    ['-3', '-1', 'reduce'],
  ] as const)('%s → %s is %s', (before, after, kind) => {
    expect(moveKind(decimal(before), decimal(after))).toBe(kind);
  });
});

describe('perpMoves', () => {
  it('merges the fills of one order with an exact average price', () => {
    const moves = perpMoves([
      fill({ side: 'buy', size: decimal('1'), price: decimal('100'), startPosition: decimal('0') }),
      fill({
        side: 'buy',
        size: decimal('3'),
        price: decimal('104'),
        startPosition: decimal('1'),
        time: new Date('2026-12-01T10:00:05Z'),
      }),
    ]);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({
      kind: 'open',
      side: 'long',
      size: '4',
      price: '103',
      value: '412',
      positionBefore: '0',
      positionAfter: '4',
      fee: '0.2',
      realizedPnl: '-0.2',
    });
  });

  it('keeps orders apart and in time order, with the closed side and the realised PnL net of fees', () => {
    const moves = perpMoves([
      fill({
        side: 'buy',
        size: decimal('2'),
        startPosition: decimal('-2'),
        closedPnl: decimal('50'),
        orderId: '2',
        time: new Date('2026-12-02T00:00:00Z'),
      }),
      fill({ side: 'sell', size: decimal('2'), startPosition: decimal('0'), orderId: '1' }),
    ]);
    expect(moves.map((m) => [m.orderId, m.kind, m.side, m.realizedPnl])).toEqual([
      ['1', 'open', 'short', '-0.1'],
      ['2', 'close', 'short', '49.9'],
    ]);
  });

  it('calls an order that crosses zero a flip, on the side it ends on', () => {
    const [move] = perpMoves([fill({ side: 'sell', size: decimal('3'), startPosition: decimal('1') })]);
    expect(move).toMatchObject({ kind: 'flip', side: 'short', positionAfter: '-2' });
  });

  it('reads the final position from the last fill, not by adding sizes', () => {
    const [move] = perpMoves([
      fill({ side: 'buy', size: decimal('1'), startPosition: decimal('5') }),
      // Another order filled in between: this fill starts from 10, not 6.
      fill({ side: 'buy', size: decimal('1'), startPosition: decimal('10'), time: new Date('2026-12-01T11:00:00Z') }),
    ]);
    expect(move).toMatchObject({ kind: 'increase', positionBefore: '5', positionAfter: '11' });
  });
});
