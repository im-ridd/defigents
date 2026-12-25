import { decimal } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FundingVenue } from './config.ts';
import { cheapestPairs, costOfMoves, marginMoves, type PricedPair, type Wanted } from './plan-choice.ts';
import type { CampaignVenue } from './plan-config.ts';

const CAMPAIGNS: readonly string[] = ['pacifica', 'arch', 'imperial'];

/** Like "BTC pacifica/lighter": short on the first venue, long on the second. */
function pair(name: string, cost: number): PricedPair {
  const [coin = '', venues = ''] = name.split(' ');
  const [short, long] = venues.split('/') as [FundingVenue, FundingVenue];
  const campaigns = [short, long].filter((v): v is CampaignVenue => CAMPAIGNS.includes(v));
  return { coin, short, long, campaigns, cost };
}
const nameOf = ({ coin, short, long }: PricedPair): string => `${coin} ${short}/${long}`;

function chosen(offers: Readonly<Record<string, number>>, wanted: Partial<Wanted<PricedPair>> = {}): string[] {
  const pairs = Object.entries(offers).map(([name, cost]) => pair(name, cost));
  return cheapestPairs(pairs, {
    missing: new Map([
      ['pacifica', 2],
      ['arch', 2],
    ]),
    allowed: 1,
    opposites: ['hyperliquid', 'lighter'],
    moving: () => 0,
    ...wanted,
  }).map(nameOf);
}

describe('the pairs a plan chooses', () => {
  it('takes the pairs that serve two campaigns when they cost less than one for each', () => {
    const apart = { 'AAA pacifica/lighter': 0.2, 'BBB pacifica/lighter': 0.2, 'AAA arch/hyperliquid': 0.1 };
    expect(chosen({ ...apart, 'CCC pacifica/arch': 0.3, 'DDD arch/pacifica': 0.35 })).toEqual([
      'CCC pacifica/arch',
      'DDD arch/pacifica',
    ]);
  });

  it('mixes the two kinds when that is the cheapest way', () => {
    const offers = {
      'AAA pacifica/lighter': 0.2,
      'BBB arch/lighter': 0.2,
      'CCC pacifica/arch': 0.3,
      'DDD pacifica/arch': 0.5,
    };
    expect(chosen(offers)).toEqual(['CCC pacifica/arch', 'AAA pacifica/lighter', 'BBB arch/lighter']);
  });

  it('leaves no campaign out when three of them only have each other', () => {
    const offers = Object.fromEntries(
      ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].flatMap((coin) => [
        [`${coin} pacifica/arch`, 0.1],
        [`${coin} pacifica/imperial`, 0.2],
        [`${coin} arch/imperial`, 0.3],
      ]),
    );
    const missing = new Map<CampaignVenue, number>([
      ['pacifica', 2],
      ['arch', 2],
      ['imperial', 2],
    ]);
    const pairs = chosen(offers, { missing, opposites: [] });
    // The two cheapest pairs would fill Pacifica and Arch, and leave Imperial without anyone.
    expect(pairs).toHaveLength(3);
    expect(new Set(pairs.map((name) => name.split(' ')[1]))).toEqual(
      new Set(['pacifica/arch', 'pacifica/imperial', 'arch/imperial']),
    );
    expect(new Set(pairs.map((name) => name.split(' ')[0])).size).toBe(3);
  });

  it('leaves a shared pair whose coin is worth more to each campaign alone', () => {
    const offers = {
      'AAA pacifica/arch': 0.2,
      'AAA pacifica/lighter': -0.5,
      'AAA arch/hyperliquid': 0,
      'BBB pacifica/lighter': 0.3,
      'BBB arch/lighter': 0.3,
    };
    const missing = new Map<CampaignVenue, number>([
      ['pacifica', 1],
      ['arch', 1],
    ]);
    // Lighter holds AAA for Pacifica and BBB for Arch: -0.2 against the 0.2 of the shared pair.
    expect(chosen(offers, { missing })).toEqual(['AAA pacifica/lighter', 'BBB arch/lighter']);
  });

  it('puts the other legs on one venue at a time, first of all the one that makes the most volume', () => {
    const offers = {
      'AAA pacifica/hyperliquid': 0.1,
      'BBB pacifica/lighter': 0.4,
      'CCC lighter/pacifica': 0.4,
      'DDD arch/hyperliquid': 0.1,
    };
    expect(chosen(offers, { missing: new Map([['pacifica', 2]]) })).toEqual([
      'BBB pacifica/lighter',
      'CCC lighter/pacifica',
    ]);
    expect(chosen({ ...offers, 'EEE pacifica/hyperliquid': 0.5 }, { missing: new Map([['pacifica', 2]]) })).toEqual([
      'AAA pacifica/hyperliquid',
      'EEE pacifica/hyperliquid',
    ]);
  });

  it('never holds a coin twice on a venue', () => {
    const offers = { 'AAA pacifica/lighter': 0.1, 'AAA arch/lighter': 0.1, 'BBB arch/lighter': 0.9 };
    expect(chosen(offers)).toEqual(['AAA pacifica/lighter', 'BBB arch/lighter']);
  });

  it('counts what a venue would cost to get the money there', () => {
    const offers = {
      'AAA pacifica/lighter': 0.3,
      'BBB pacifica/lighter': 0.3,
      'AAA pacifica/hyperliquid': 0.2,
      'BBB pacifica/hyperliquid': 0.2,
    };
    const toHyperliquid = (cost: number) => (pairs: readonly PricedPair[]) =>
      pairs.some((p) => p.long === 'hyperliquid') ? cost : 0;
    const missing = new Map<CampaignVenue, number>([['pacifica', 2]]);
    expect(chosen(offers, { missing, moving: toHyperliquid(0.1) })).toContain('AAA pacifica/hyperliquid');
    expect(chosen(offers, { missing, moving: toHyperliquid(0.3) })).toContain('AAA pacifica/lighter');
  });

  it('leaves out what does not fit, and the dearest pairs until the rest pays for its moves too', () => {
    expect(chosen({ 'AAA pacifica/lighter': 1.1, 'BBB pacifica/arch': 1.9 })).toEqual(['BBB pacifica/arch']);
    const offers = { 'AAA pacifica/lighter': 0.4, 'BBB pacifica/lighter': 0.9 };
    // The venue has the margin of one of them already.
    const forTwo = (cost: number) => (pairs: readonly PricedPair[]) => (pairs.length > 1 ? cost : 0);
    expect(chosen(offers, { moving: forTwo(0.7) })).toEqual(['AAA pacifica/lighter', 'BBB pacifica/lighter']);
    expect(chosen(offers, { moving: forTwo(0.8) })).toEqual(['AAA pacifica/lighter']);
    expect(chosen(offers, { moving: () => 0.8 })).toEqual([]);
  });
});

describe('the money of the pairs chosen', () => {
  const amounts = (by: Partial<Record<FundingVenue, string>>) =>
    new Map(Object.entries(by).map(([venue, amount]) => [venue as FundingVenue, decimal(amount)]));
  const moved = (needs: Parameters<typeof amounts>[0], free: Parameters<typeof amounts>[0], aside = '0') => {
    const moves = marginMoves({ needs: amounts(needs), free: amounts(free), aside: decimal(aside) });
    return {
      moves: moves.map(({ from, to, amount }) => `${amount} ${from ?? 'aside'} > ${to}`),
      cost: costOfMoves(moves),
    };
  };
  const NEEDS = { pacifica: '500', lighter: '500' };

  it('comes first from what is on no venue, with its reserve, and costs nothing', () => {
    expect(moved(NEEDS, { pacifica: '0', lighter: '0' }, '2500')).toEqual({
      moves: ['625 aside > pacifica', '625 aside > lighter'],
      cost: '0',
    });
  });

  it('then from the venues that can spare it, which costs', () => {
    expect(moved(NEEDS, { pacifica: '510', lighter: '0', extended: '800' })).toEqual({
      moves: ['626 extended > lighter'],
      cost: '1',
    });
    expect(moved(NEEDS, { pacifica: '625', lighter: '0', extended: '400', hyperliquid: '300' }, '100')).toEqual({
      moves: ['100 aside > lighter', '400 extended > lighter', '127 hyperliquid > lighter'],
      cost: '2',
    });
  });

  it('leaves alone the venues that have the margin already', () => {
    expect(moved(NEEDS, { pacifica: '500', lighter: '560', extended: '900' }, '100').moves).toEqual([]);
    expect(moved({}, { pacifica: '0' }, '2500').moves).toEqual([]);
  });

  it('shares out what there is when the reserve is not whole any more', () => {
    expect(moved(NEEDS, { pacifica: '450', lighter: '600' }).moves).toEqual(['75 lighter > pacifica']);
    // Not worth its cost.
    expect(moved(NEEDS, { pacifica: '498', lighter: '504' }).moves).toEqual([]);
  });
});
