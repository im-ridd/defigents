import { describe, expect, it } from 'vitest';
import { sectionHref, walletHref } from './wallet-scope.ts';

describe('section links', () => {
  it('keep the picked wallet on the pages that show it', () => {
    expect(sectionHref('w1', '/earn')).toBe('/earn?wallet=w1');
    expect(sectionHref(undefined, '/')).toBe('/');
  });

  it('open Smart Money as it is, never the home page', () => {
    expect(sectionHref('w1', '/smart-money')).toBe('/smart-money');
    expect(sectionHref(undefined, '/smart-money')).toBe('/smart-money');
    // The switcher still goes home from a page that does not show wallets.
    expect(walletHref('w1', '/smart-money')).toBe('/?wallet=w1');
  });
});
