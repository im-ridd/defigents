import { describe, expect, it } from 'vitest';
import { closedPositions, type HistoryFill } from './closed-positions.ts';
import { BTC, d, ETH, fill } from './trading-fixtures.test-support.ts';
import type { FillKind } from './venue.ts';

function historyFill(
  side: 'buy' | 'sell',
  size: string,
  price: string,
  fee: string,
  closedPnl = '0',
  over: { orderId?: string; kind?: FillKind; market?: typeof BTC } = {},
): HistoryFill {
  return {
    ...fill(side, size, price, fee, over.market ?? BTC),
    orderId: over.orderId,
    kind: over.kind ?? 'trade',
    closedPnl: d(closedPnl),
  };
}

describe('closed positions from fills', () => {
  it('rebuilds a short opened and flattened (the user test of 2026-12-16)', () => {
    const [short] = closedPositions(
      [
        historyFill('sell', '0.00226', '44047', '0.044795', '0', { orderId: 'entry' }),
        historyFill('buy', '0.00226', '43861', '0.044606', '0.42036', { orderId: 'flatten' }),
      ],
      [],
    );
    expect(short).toMatchObject({
      market: BTC,
      side: 'short',
      size: '0.00226',
      entryPrice: '44047',
      exitPrice: '43861',
      pnl: '0.42036',
      fees: '0.089401',
      funding: '0',
      net: '0.330959',
      openingOrderId: 'entry',
      closingOrderId: 'flatten',
      closingKind: 'trade',
      fills: 2,
    });
  });

  it('averages a long closed in two take profits, and counts the funding while it was open', () => {
    const entry = historyFill('buy', '0.00091', '43865', '0.017962');
    const first = historyFill('sell', '0.00045', '44005', '0.008911', '0.063');
    const last = historyFill('sell', '0.00046', '43745', '0.009055', '-0.0552', { kind: 'trade', orderId: 'stop' });
    const funding = [
      { market: BTC, at: new Date(entry.at.getTime() - 1000), amount: d('9') },
      { market: BTC, at: new Date(first.at.getTime()), amount: d('-0.002') },
      { market: ETH, at: new Date(first.at.getTime()), amount: d('5') },
    ];
    const [long] = closedPositions([last, entry, first], funding);
    expect(long).toMatchObject({
      side: 'long',
      size: '0.00091',
      entryPrice: '43865',
      exitPrice: '43873.57142857',
      pnl: '0.0078',
      fees: '0.035928',
      funding: '-0.002',
      net: '-0.030128',
      closingOrderId: 'stop',
      fills: 3,
    });
  });

  it('ends a trip on a flip and opens the next with the rest, sharing the fee', () => {
    const closed = closedPositions(
      [
        historyFill('buy', '1', '100', '0.1'),
        historyFill('sell', '3', '110', '0.3', '10'),
        historyFill('buy', '2', '105', '0.2', '10'),
      ],
      [],
    );
    expect(closed).toHaveLength(2);
    const [short, long] = closed;
    expect(long).toMatchObject({ side: 'long', size: '1', exitPrice: '110', fees: '0.2', net: '9.8' });
    expect(short).toMatchObject({ side: 'short', size: '2', entryPrice: '110', exitPrice: '105', fees: '0.4' });
  });

  it('leaves out a position still open, and keeps markets apart', () => {
    const closed = closedPositions(
      [
        historyFill('buy', '1', '100', '0'),
        historyFill('sell', '1', '3000', '0', '0', { market: ETH }),
        historyFill('buy', '1', '2900', '0', '100', { market: ETH, kind: 'liquidation' }),
      ],
      [],
    );
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({
      market: ETH,
      side: 'short',
      closingKind: 'liquidation',
      closingOrderId: undefined,
    });
  });
});
