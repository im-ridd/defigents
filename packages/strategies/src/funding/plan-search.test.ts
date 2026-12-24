import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FundingVenue } from './config.ts';
import type { CampaignVenue } from './plan-config.ts';
import { comparedIn, type PlanOffer, type ReadPair } from './plan-search.ts';

const CAMPAIGNS: readonly string[] = ['pacifica', 'arch'];
const PRICES = { short: decimal('100'), long: decimal('100') };

/** Like "BTC pacifica/lighter": short on the first venue, long on the second. */
function offer(name: string, cost: number): PlanOffer {
  const [coin = '', venues = ''] = name.split(' ');
  const [short, long] = venues.split('/') as [FundingVenue, FundingVenue];
  const campaigns = [short, long].filter((v): v is CampaignVenue => CAMPAIGNS.includes(v));
  return { coin, short, long, campaigns, cost, spread: 0.1, size: decimal('1'), fill: PRICES, back: PRICES };
}
const read = (offers: readonly PlanOffer[]): ReadPair[] => offers.map((o) => ({ pair: o, offer: o }));
const told = (pairs: ReturnType<typeof comparedIn>): string[] =>
  pairs.map((p) => `${p.chosen === true ? '* ' : ''}${p.coin} ${p.short}/${p.long} ${String(p.cost)}`);

describe('what a look compared', () => {
  const alone = offer('AAA lighter/arch', -6);
  const shared = offer('AAA pacifica/arch', -4);
  const dearer = offer('AAA pacifica/lighter', 1);
  const other = offer('BBB pacifica/lighter', 0);

  it('is the cheapest pair of each coin for each campaign', () => {
    // The shared one makes the volume of two: -2 for each, the least for Pacifica and not for Arch.
    expect(told(comparedIn(read([dearer, shared, alone, other]), [], 12))).toEqual([
      'AAA lighter/arch -6',
      'AAA pacifica/arch -4',
      'BBB pacifica/lighter 0',
    ]);
  });

  it('always has the pairs that were chosen, whatever they cost', () => {
    expect(told(comparedIn(read([alone, shared, dearer, other]), [dearer], 2))).toEqual([
      'AAA lighter/arch -6',
      '* AAA pacifica/lighter 1',
    ]);
  });

  it('ends with the coins that had too few orders', () => {
    const thin = (name: string): ReadPair => ({ pair: offer(name, 0), offer: undefined });
    const pairs = [thin('CCC arch/lighter'), thin('BBB pacifica/hyperliquid'), ...read([other])];
    expect(told(comparedIn(pairs, [other], 12))).toEqual(['* BBB pacifica/lighter 0', 'CCC arch/lighter null']);
    expect(comparedIn(pairs, [other], 1)).toHaveLength(1);
  });
});
