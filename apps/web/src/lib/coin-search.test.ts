import { describe, expect, it } from 'vitest';
import { matchesCoin } from './coin-search.ts';

describe('matchesCoin', () => {
  const eth = { name: 'Ethereum', symbol: 'ETH' };
  it('finds a coin by part of its name or symbol, whatever the case', () => {
    expect(matchesCoin(eth, 'ether')).toBe(true);
    expect(matchesCoin(eth, ' eth ')).toBe(true);
    expect(matchesCoin({ name: 'Wrapped thing', symbol: null }, 'wrap')).toBe(true);
    expect(matchesCoin(eth, 'sol')).toBe(false);
  });

  it('matches everything when the search is empty', () => {
    expect(matchesCoin(eth, '  ')).toBe(true);
  });
});
