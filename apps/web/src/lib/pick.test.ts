import { describe, expect, it } from 'vitest';
import { choicesLike } from './pick.ts';

const COINS = [
  { label: 'Wrapped Bitcoin', find: 'WBTC' },
  { label: 'Bitcoin', find: 'BTC' },
  { label: 'USDC', note: 'Base' },
  { label: 'USDC', note: 'Arbitrum' },
];

describe('the choices of a list, searched', () => {
  it('keeps them all, in their order, when nothing is typed', () => {
    expect(choicesLike(COINS, '  ')).toBe(COINS);
  });

  it('puts first the names that start with what is typed', () => {
    expect(choicesLike(COINS, 'bitc').map((c) => c.label)).toEqual(['Bitcoin', 'Wrapped Bitcoin']);
  });

  it('looks in the small line and in the other words too, in any case', () => {
    expect(choicesLike(COINS, 'wbtc').map((c) => c.label)).toEqual(['Wrapped Bitcoin']);
    expect(choicesLike(COINS, 'base USDC')).toEqual([COINS[2]]);
  });

  it('finds nothing when a word is nowhere', () => {
    expect(choicesLike(COINS, 'bitcoin cash')).toEqual([]);
  });
});
