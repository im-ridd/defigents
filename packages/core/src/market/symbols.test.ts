import { describe, expect, it } from 'vitest';
import { coinBase, scopeNamer, venueBase } from './symbols.ts';

describe('coin names across venues', () => {
  it('drops the unit of the small coins on each venue', () => {
    expect(coinBase('kPEPE')).toBe('PEPE');
    expect(coinBase('BTC')).toBe('BTC');
    expect(coinBase('kaito')).toBe('kaito');
    expect(venueBase('1000PEPE')).toBe('PEPE');
    expect(venueBase('1000000MOG')).toBe('MOG');
    expect(venueBase('1MBABYDOGE')).toBe('BABYDOGE');
    expect(venueBase('1INCH')).toBe('1INCH');
    expect(venueBase('btc')).toBe('BTC');
  });

  it('names a venue coin as the Hyperliquid coin within a scope, and leaves out the others', () => {
    const name = scopeNamer({ coins: ['BTC', 'kPEPE', 'HYPE'] });
    expect(name('BTC')).toBe('BTC');
    expect(name('1000PEPE')).toBe('kPEPE');
    expect(name('PEPE')).toBe('kPEPE');
    expect(name('DOGE')).toBeUndefined();
    expect(scopeNamer()('1000PEPE')).toBe('PEPE');
  });
});
