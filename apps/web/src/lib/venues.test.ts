import { existsSync } from 'node:fs';
import { accountVenue } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { hasAccount, PERP_VENUES, venueOfOperation } from './venues.ts';

describe('the perp venues of the pages', () => {
  it('describes every venue the API serves', () => {
    expect(Object.keys(PERP_VENUES)).toEqual(accountVenue.options);
  });

  it('has a logo for each of them', () => {
    for (const slug of accountVenue.options) {
      expect(existsSync(new URL(`../../public/venues/${slug}.webp`, import.meta.url)), slug).toBe(true);
    }
  });

  it('finds the account of a wallet by the address the venue uses', () => {
    const evmOnly = { evmAddress: '0x01', solanaAddress: null, archAddress: null };
    const solanaOnly = { evmAddress: null, solanaAddress: 'So1', archAddress: null };
    expect(hasAccount(PERP_VENUES.hyperliquid, evmOnly)).toBe(true);
    expect(hasAccount(PERP_VENUES.hyperliquid, solanaOnly)).toBe(false);
    expect(hasAccount(PERP_VENUES.pacifica, evmOnly)).toBe(false);
    expect(hasAccount(PERP_VENUES.pacifica, solanaOnly)).toBe(true);
    expect(hasAccount(PERP_VENUES.arch, evmOnly)).toBe(false);
    expect(hasAccount(PERP_VENUES.arch, { ...evmOnly, archAddress: 'ab' })).toBe(true);
  });

  it('names the venue of a deposit, from its chain where the deposit does not', () => {
    const solana = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
    const name = (venue: string | null, chain: string) => venueOfOperation({ venue, chain })?.name;
    expect(name('venue:imperial', solana)).toBe('Imperial');
    expect(name('venue:pacifica', solana)).toBe('Pacifica');
    expect(name(null, solana)).toBe('Pacifica');
    expect(name(null, 'eip155:42161')).toBe('Hyperliquid');
    expect(name(null, 'eip155:1')).toBeUndefined();
  });

  it('knows Arch moves money on several networks', () => {
    const venue = (chain: string) => venueOfOperation({ venue: 'venue:arch', chain });
    expect(venue('eip155:8453')).toMatchObject({ name: 'Arch', chainName: 'Base', withdrawalFee: '0.1' });
    expect(venue('eip155:42161')?.chainName).toBe('Arbitrum');
  });
});
