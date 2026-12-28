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
  ARCH_VENUE,
  TRADING_VENUES,
  venueAccount,
  venueDepositRoute,
  IMPERIAL_VENUE,
  venueOfMarket,
  venueOfMove,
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
    expect(TRADING_VENUES.map((v) => openingLimit(v, platform))).toEqual(['500', '500', '500', '500']);
    expect(openingLimit({ ...PACIFICA_VENUE, openingCap: decimal('20') }, platform)).toBe('20');
    expect(openingLimit({ ...PACIFICA_VENUE, openingCap: decimal('900') }, platform)).toBe('500');
  });

  it('finds the account of a wallet at the address the venue uses', () => {
    const both = { evmAddress: EVM, solanaAddress: SOLANA };
    expect(venueAccount(HYPERLIQUID_VENUE, both)).toBe(EVM.toLowerCase());
    // Base58: another case is another address.
    expect(venueAccount(PACIFICA_VENUE, both)).toBe(SOLANA);
    expect(venueAccount(ARCH_VENUE, { ...both, archAddress: 'ab'.repeat(32) })).toBe('ab'.repeat(32));
  });

  it('has no account for a wallet without that address', () => {
    expect(venueAccount(HYPERLIQUID_VENUE, { evmAddress: null, solanaAddress: SOLANA })).toBeNull();
    expect(venueAccount(ARCH_VENUE, { evmAddress: EVM, solanaAddress: SOLANA })).toBeNull();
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
    expect(IMPERIAL_VENUE.botModes).toEqual([]);
  });

  it('knows the venue of a move by its name, and an old one by its chain', () => {
    for (const { venue } of TRADING_VENUES) expect(venueOfMove(venue, 'eip155:1')?.venue).toBe(venue);
    expect(venueOfMove('venue:gone', 'eip155:42161')).toBeUndefined();
    const chainOf = (venue: typeof PACIFICA_VENUE) => venueDepositRoute(venue.venue, 'mainnet')?.chain ?? '';
    expect(venueOfMove(null, chainOf(HYPERLIQUID_VENUE))).toBe(HYPERLIQUID_VENUE);
    // Imperial shares the chain, and came later: a move without a name was never its.
    expect(venueOfMove(null, chainOf(IMPERIAL_VENUE))).toBe(PACIFICA_VENUE);
    expect(venueOfMove(null, 'eip155:1')).toBeUndefined();
  });

  it('gives the way to deposit only where there is one', () => {
    expect(venueDepositRoute(HYPERLIQUID_VENUE.venue, 'mainnet')).toBe(HYPERLIQUID_DEPOSITS.mainnet);
    expect(venueDepositRoute(PACIFICA_VENUE.venue, 'mainnet')).toBe(PACIFICA_DEPOSITS.mainnet);
    expect(venueDepositRoute(PACIFICA_VENUE.venue, 'testnet')).toBeUndefined();
  });
});
