import { describe, expect, it } from 'vitest';
import { HYPERLIQUID_DEPOSITS } from './hyperliquid.ts';
import { PACIFICA_DEPOSITS } from './pacifica.ts';
import { decimal } from '../decimal.ts';
import type { AssetId } from '../ids/caip.ts';
import { perpAssetId } from '../smart-money/model.ts';
import {
  HYPERLIQUID_VENUE,
  marketSymbol,
  openingLimit,
  PACIFICA_VENUE,
  TRADING_VENUES,
  venueAccount,
  venueDepositRoute,
  venueOfDepositChain,
  venueOfMarket,
} from './trading-venue.ts';

const EVM = '0xAbC0000000000000000000000000000000000001';
/** Solana's clock sysvar: nobody's wallet. */
const SOLANA = 'SysvarC1ock11111111111111111111111111111111';

describe('trading venues', () => {
  it('has one entry per venue, each with its own path', () => {
    expect(new Set(TRADING_VENUES.map((v) => v.venue)).size).toBe(TRADING_VENUES.length);
    expect(new Set(TRADING_VENUES.map((v) => v.slug)).size).toBe(TRADING_VENUES.length);
  });

  it('caps the orders that open at the platform, or lower on a venue still on trial', () => {
    const platform = decimal('500');
    expect(TRADING_VENUES.map((v) => openingLimit(v, platform))).toEqual(['500', '500']);
    expect(openingLimit({ ...PACIFICA_VENUE, openingCap: decimal('20') }, platform)).toBe('20');
    expect(openingLimit({ ...PACIFICA_VENUE, openingCap: decimal('900') }, platform)).toBe('500');
  });

  it('finds the account of a wallet at the address the venue uses', () => {
    const both = { evmAddress: EVM, solanaAddress: SOLANA };
    expect(venueAccount(HYPERLIQUID_VENUE, both)).toBe(EVM.toLowerCase());
    // Base58: another case is another address.
    expect(venueAccount(PACIFICA_VENUE, both)).toBe(SOLANA);
  });

  it('has no account for a wallet without that address', () => {
    expect(venueAccount(HYPERLIQUID_VENUE, { evmAddress: null, solanaAddress: SOLANA })).toBeNull();
    expect(venueAccount(PACIFICA_VENUE, { evmAddress: EVM, solanaAddress: null })).toBeNull();
  });

  it('knows the venue of a perp from its id, and of nothing else', () => {
    for (const venue of TRADING_VENUES) expect(venueOfMarket(perpAssetId(venue.venue, 'BTC'))).toBe(venue);
    expect(venueOfMarket('eip155:1/slip44:60' as AssetId)).toBeUndefined();
  });

  it('names a market from its id', () => {
    for (const venue of TRADING_VENUES) expect(marketSymbol(perpAssetId(venue.venue, 'kPEPE'))).toBe('kPEPE');
  });

  it('lets bots trade real funds only where they were tried', () => {
    expect(HYPERLIQUID_VENUE.botModes).toEqual(['paper', 'live']);
    expect(PACIFICA_VENUE.botModes).toEqual(['paper']);
  });

  it('knows the venue from the chain its deposits go through', () => {
    for (const venue of TRADING_VENUES) {
      expect(venueOfDepositChain(venueDepositRoute(venue.venue, 'mainnet')?.chain ?? '')).toBe(venue);
    }
    expect(venueOfDepositChain('eip155:1')).toBeUndefined();
  });

  it('gives the way to deposit only where there is one', () => {
    expect(venueDepositRoute(HYPERLIQUID_VENUE.venue, 'mainnet')).toBe(HYPERLIQUID_DEPOSITS.mainnet);
    expect(venueDepositRoute(PACIFICA_VENUE.venue, 'mainnet')).toBe(PACIFICA_DEPOSITS.mainnet);
    expect(venueDepositRoute(PACIFICA_VENUE.venue, 'testnet')).toBeUndefined();
  });
});
