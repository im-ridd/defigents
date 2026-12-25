import { accountVenue, tradingVenue } from '@defigents/api-contract';
import { HYPERLIQUID_VENUE, PACIFICA_VENUE } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { ManagedWalletRow } from './agents-repository.ts';
import { ORDER_VENUES, servedVenue, venueName, venueWallet } from './trading-venues.ts';

const ctx = { tenantId: 'tenant', userId: 'user' };

const WALLET = {
  id: 'wallet',
  name: 'Trading',
  state: 'active',
  evmAddress: '0xAbCd000000000000000000000000000000000001',
  solanaAddress: null,
  pausedAt: null,
} as unknown as ManagedWalletRow;

function agents(row: ManagedWalletRow | undefined, pausedAt: Date | null = null) {
  return {
    wallet: () => Promise.resolve(row),
    activation: () => Promise.resolve({ pausedAt } as never),
  };
}

describe('the venues the API serves', () => {
  it('knows every venue the contract names in the paths', () => {
    expect(accountVenue.options.map((slug) => servedVenue(slug).slug)).toEqual(accountVenue.options);
    expect(servedVenue('hyperliquid')).toBe(HYPERLIQUID_VENUE);
    expect(servedVenue('pacifica')).toBe(PACIFICA_VENUE);
  });

  it('sends orders only where the contract takes them', () => {
    expect(ORDER_VENUES.map((v) => v.slug)).toEqual(tradingVenue.options);
    expect(ORDER_VENUES).not.toContain(PACIFICA_VENUE);
  });

  it('names a venue from its id', () => {
    expect(venueName(HYPERLIQUID_VENUE.venue)).toBe('Hyperliquid');
    expect(venueName('venue:elsewhere')).toBe('The venue');
  });
});

describe('a managed wallet on a venue', () => {
  it('is its EVM address, in lowercase, or its Solana one', async () => {
    const onHyperliquid = await venueWallet(agents(WALLET), ctx, 'wallet', HYPERLIQUID_VENUE);
    expect(onHyperliquid.account).toBe('0xabcd000000000000000000000000000000000001');
    const solana = { ...WALLET, solanaAddress: 'So1anaAddress' };
    expect((await venueWallet(agents(solana), ctx, 'wallet', PACIFICA_VENUE)).account).toBe('So1anaAddress');
  });

  it('is refused without an address of the kind the venue uses', async () => {
    await expect(venueWallet(agents(WALLET), ctx, 'wallet', PACIFICA_VENUE)).rejects.toMatchObject({
      code: 'WALLET_STATE',
      message: 'This wallet has no Solana address',
    });
    await expect(
      venueWallet(agents({ ...WALLET, evmAddress: null }), ctx, 'wallet', HYPERLIQUID_VENUE),
    ).rejects.toThrow('This wallet has no EVM address');
  });

  it('is refused when unknown, not active, or paused where that counts', async () => {
    await expect(venueWallet(agents(undefined), ctx, 'wallet', HYPERLIQUID_VENUE)).rejects.toThrow('Wallet not found');
    await expect(
      venueWallet(agents({ ...WALLET, state: 'pending' }), ctx, 'wallet', HYPERLIQUID_VENUE),
    ).rejects.toThrow('This wallet is not active yet');
    const paused = agents(WALLET, new Date());
    await expect(venueWallet(paused, ctx, 'wallet', HYPERLIQUID_VENUE)).resolves.toMatchObject({ row: WALLET });
    await expect(
      venueWallet(paused, ctx, 'wallet', HYPERLIQUID_VENUE, { unpaused: { message: 'Resume it first' } }),
    ).rejects.toThrow('Resume it first');
  });
});
