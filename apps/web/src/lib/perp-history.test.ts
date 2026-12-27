import type { ClosedPositionView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { closedRoe, heldFor, recentCloses, type ClosesRead } from './perp-history.ts';
import { PERP_VENUES } from './venues.ts';

describe('perp history', () => {
  it('measures the result on the margin used, like a ROE', () => {
    const short = { net: '0.330959', size: '0.00226', entryPrice: '44047', leverage: 10 };
    expect(closedRoe(short)?.toFixed(2)).toBe('3.32');
    expect(closedRoe({ ...short, leverage: null })).toBeNull();
  });

  it('says how long a position was held', () => {
    const at = (ms: number): string => new Date(Date.UTC(2026, 11, 16) + ms).toISOString();
    expect(heldFor(at(0), at(45_000))).toBe('45s');
    expect(heldFor(at(0), at(3 * 60_000 + 29_000))).toBe('3m');
    expect(heldFor(at(0), at(3 * 3_600_000 + 5 * 60_000))).toBe('3h 5m');
    expect(heldFor(at(0), at(2 * 3_600_000))).toBe('2h');
    expect(heldFor(at(0), at(2 * 86_400_000 + 4 * 3_600_000))).toBe('2d 4h');
  });
});

describe('recent closes', () => {
  const closed = (market: string, minute: number): ClosedPositionView => ({
    market,
    side: 'short',
    size: '0.00216',
    entryPrice: '49916.7',
    exitPrice: '49932.6',
    leverage: 10,
    openedAt: new Date(Date.UTC(2026, 11, 27, 17, 0)).toISOString(),
    closedAt: new Date(Date.UTC(2026, 11, 27, 17, minute)).toISOString(),
    pnl: '-0.034302',
    fees: '0.021566',
    funding: '0',
    net: '-0.055868',
    cause: 'market',
  });
  const read = (venue: ClosesRead['venue'], change: Partial<ClosesRead>): ClosesRead => ({
    wallet: { id: 'w1', name: 'First' },
    venue,
    positions: [],
    failed: false,
    ...change,
  });

  it('puts the wallets and exchanges together, the latest first', () => {
    const { rows, loading, missing } = recentCloses([
      read(PERP_VENUES.imperial, { positions: [closed('BTC', 28), closed('SOL', 5)] }),
      read(PERP_VENUES.pacifica, { wallet: { id: 'w2', name: 'Second' }, positions: [closed('ETH', 10)] }),
    ]);
    expect(rows.map((r) => [r.wallet.name, r.venue.name, r.position.market])).toEqual([
      ['First', 'Imperial', 'BTC'],
      ['Second', 'Pacifica', 'ETH'],
      ['First', 'Imperial', 'SOL'],
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
    expect([loading, missing]).toEqual([false, []]);
  });

  it('keeps the last twenty', () => {
    const positions = Array.from({ length: 25 }, (_, i) => closed('BTC', 59 - i));
    const { rows } = recentCloses([read(PERP_VENUES.imperial, { positions })]);
    expect(rows).toHaveLength(20);
    expect(rows.at(-1)?.position.closedAt).toBe(positions[19]?.closedAt);
  });

  it('tells what is still read from what cannot be, and shows an old answer after a failure', () => {
    const waiting = recentCloses([
      read(PERP_VENUES.imperial, { positions: undefined, failed: true }),
      read(PERP_VENUES.pacifica, { positions: undefined }),
    ]);
    expect(waiting).toEqual({ rows: [], loading: true, missing: ['Imperial'] });
    const old = recentCloses([read(PERP_VENUES.imperial, { positions: [closed('BTC', 28)], failed: true })]);
    expect([old.rows.length, old.loading, old.missing]).toEqual([1, false, []]);
  });
});
