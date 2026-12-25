import { tradingVenue } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { hasAccount, PERP_VENUES, venueOnChain } from './venues.ts';

describe('the perp venues of the pages', () => {
  it('describes every venue the API serves', () => {
    expect(Object.keys(PERP_VENUES)).toEqual(tradingVenue.options);
  });

  it('finds the account of a wallet by the address the venue uses', () => {
    const venue = PERP_VENUES.hyperliquid;
    expect(hasAccount(venue, { evmAddress: '0x01', solanaAddress: null })).toBe(true);
    expect(hasAccount(venue, { evmAddress: null, solanaAddress: 'So1' })).toBe(false);
  });

  it('names the venue of a deposit from its chain', () => {
    expect(venueOnChain('eip155:42161')?.name).toBe('Hyperliquid');
    expect(venueOnChain('eip155:1')).toBeUndefined();
  });
});
