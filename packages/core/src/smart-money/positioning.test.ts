import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { netExposure, positioningOf, type HeldPosition } from './positioning.ts';

const BTC = 'venue:hyperliquid/perp:BTC';
const ETH = 'venue:hyperliquid/perp:ETH';

function held(address: string, asset: string, side: HeldPosition['side'], value: string): HeldPosition {
  return { address, asset, side, value: decimal(value) };
}

describe('positioning', () => {
  it('counts the traders and the dollars on each side of every coin, the most held first', () => {
    const coins = positioningOf([
      held('a', ETH, 'short', '1000'),
      held('a', BTC, 'long', '500000.5'),
      held('b', BTC, 'long', '100000'),
      held('c', BTC, 'short', '50000'),
    ]);
    expect(coins).toEqual([
      { asset: BTC, longs: 2, shorts: 1, longUsd: '600000.5', shortUsd: '50000' },
      { asset: ETH, longs: 0, shorts: 1, longUsd: '0', shortUsd: '1000' },
    ]);
    expect(coins.map(netExposure)).toEqual(['550000.5', '-1000']);
  });

  it('has nothing to count without positions', () => {
    expect(positioningOf([])).toEqual([]);
  });
});
