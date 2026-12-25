import { accountVenue, tradingVenue } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { hasAccount, PERP_VENUES, venueOnChain } from './venues.ts';

describe('the perp venues of the pages', () => {
  it('describes every venue the API serves', () => {
    expect(Object.keys(PERP_VENUES)).toEqual(accountVenue.options);
    const withOrders = Object.values(PERP_VENUES).filter((v) => v.orders);
    expect(withOrders.map((v) => v.slug)).toEqual(tradingVenue.options);
  });

  it('finds the account of a wallet by the address the venue uses', () => {
    const evmOnly = { evmAddress: '0x01', solanaAddress: null };
    const solanaOnly = { evmAddress: null, solanaAddress: 'So1' };
    expect(hasAccount(PERP_VENUES.hyperliquid, evmOnly)).toBe(true);
    expect(hasAccount(PERP_VENUES.hyperliquid, solanaOnly)).toBe(false);
    expect(hasAccount(PERP_VENUES.pacifica, evmOnly)).toBe(false);
    expect(hasAccount(PERP_VENUES.pacifica, solanaOnly)).toBe(true);
  });

  it('names the venue of a deposit from its chain', () => {
    expect(venueOnChain('eip155:42161')?.name).toBe('Hyperliquid');
    expect(venueOnChain('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp')?.name).toBe('Pacifica');
    expect(venueOnChain('eip155:1')).toBeUndefined();
  });
});
