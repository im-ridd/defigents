import type { ComparedSwap, OperatorSwapComparisonResponse, SwapWayView } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { bestWays, shareOf, swapName, swapNames, swapSizes, swapTrial } from './swap-comparison.ts';

const way = (provider: string, kind: SwapWayView['kind'], cost: string, kept: string): SwapWayView => ({
  provider,
  kind,
  typicalCost: cost,
  latestCost: cost,
  kept,
});

const ACROSS: ComparedSwap = {
  sell: { symbol: 'BTC', network: 'Bitcoin' },
  buy: { symbol: 'ETH', network: 'Ethereum' },
  usd: 1000,
  ways: [
    way('fixedfloat', 'service-no-fee', '0.3', '0'),
    way('chainflip', 'service', '0.34', '0.4'),
    way('fixedfloat', 'our-wallet', '0.7', '0.4'),
  ],
  missing: ['direct'],
};
const MONERO: ComparedSwap = {
  ...ACROSS,
  buy: { symbol: 'XMR', network: 'Monero' },
  usd: 120,
  ways: [way('exolix', 'service-no-fee', '0.44', '0'), way('exolix', 'our-wallet', '0.84', '0.4')],
};
const DATA: OperatorSwapComparisonResponse = {
  first: '2026-12-26T16:00:00.000Z',
  last: '2026-12-28T17:00:00.000Z',
  endsAt: '2027-01-02T16:00:00.000Z',
  swaps: [ACROSS, MONERO],
};
const at = (iso: string): number => Date.parse(iso);

describe('the comparison of the swap ways', () => {
  it('names the swaps with their networks, once each', () => {
    expect(swapName(ACROSS)).toBe('BTC (Bitcoin) → ETH (Ethereum)');
    expect(swapNames([ACROSS, { ...ACROSS, usd: 120 }, MONERO])).toHaveLength(2);
    expect(swapSizes([ACROSS, MONERO, { ...ACROSS, usd: 5000 }])).toEqual([120, 1000, 5000]);
  });

  it('turns shares into dollars', () => {
    expect(shareOf('0.46', 1000)).toBe('$4.60');
    expect(shareOf('0.2', 120)).toBe('$0.24');
  });

  it('finds the best of each family, among those that leave us a fee', () => {
    expect(bestWays(ACROSS)).toMatchObject({ outside: { provider: 'chainflip' }, ours: { provider: 'fixedfloat' } });
    expect(bestWays(MONERO)).toMatchObject({ outside: undefined, ours: { provider: 'exolix' } });
  });

  it('is a trial of the Lab until the week is over, then waits for the operator', () => {
    expect(swapTrial({ first: null, last: null, endsAt: null, swaps: [] })).toBeUndefined();
    const running = swapTrial(DATA, at('2026-12-28T17:30:00Z'));
    expect(running).toMatchObject({
      group: 'swaps',
      needsYou: null,
      answerAt: at('2027-01-02T16:00:00Z'),
      goals: [{ done: 2, of: 7 }],
      missing: '5 more days of quotes.',
    });
    expect(running?.soFar).toContain('in 1 of 2 cases');
    expect(swapTrial(DATA, at('2027-01-03T00:00:00Z'))).toMatchObject({
      needsYou: 'Ready to decide',
      setup: 'Quotes only, every six hours',
      answerAt: null,
      goals: [{ done: 7, of: 7 }],
    });
  });
});
