import { describe, expect, it } from 'vitest';
import { navWallet, sectionHref, walletHref } from './wallet-scope.ts';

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

describe('the wallet of the header', () => {
  it('follows the address on the pages that show wallets', () => {
    expect(navWallet('/', 'w1', 'w2')).toBe('w1');
    expect(navWallet('/earn', undefined, 'w2')).toBeUndefined();
    expect(navWallet('/coin', 'w1', null)).toBe('w1');
  });

  it('keeps the last pick on the other pages, Smart Money too', () => {
    expect(navWallet('/smart-money', undefined, 'w1')).toBe('w1');
    expect(navWallet('/smart-money/trader', undefined, '')).toBeUndefined();
    expect(navWallet('/wallets', undefined, null)).toBeUndefined();
  });
});
