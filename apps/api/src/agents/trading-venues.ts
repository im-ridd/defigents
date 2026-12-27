import { accountVenue, type AccountVenueSlug } from '@defigents/api-contract';
import { TRADING_VENUES, venueAccount, venueOfMarket, type AssetId, type TradingVenue } from '@defigents/core';
import type { TenantContext } from '@defigents/db';
import { NotFoundError, WalletPausedError, WalletStateError } from '../errors.ts';
import type { AgentsRepository, ManagedWalletRow } from './agents-repository.ts';

/**
 * The venues the API serves (ADR 0049): the ones its contract names in the paths, as `core` knows
 * them, and the account a managed wallet has on each.
 */

/** A managed wallet on a venue, as the paths name it. */
export interface VenueWalletPath {
  readonly tenantId: string;
  readonly walletId: string;
  readonly venue: AccountVenueSlug;
}

export function servedVenue(slug: AccountVenueSlug): TradingVenue {
  const found = TRADING_VENUES.find((v) => v.slug === slug);
  if (!found) throw new NotFoundError('This venue is not served');
  return found;
}

/** Every venue served: the ones a wallet or everything may have to be closed on. */
export const SERVED_VENUES: readonly TradingVenue[] = accountVenue.options.map(servedVenue);

/** The venue of a perp the database names, with its slug in the contract. */
export function marketVenue(market: string): { readonly venue: TradingVenue; readonly slug: AccountVenueSlug } {
  const venue = venueOfMarket(market as AssetId);
  if (venue === undefined) throw new NotFoundError('This venue is not served');
  return { venue, slug: accountVenue.parse(venue.slug) };
}

/** A venue's name for people, from its CAIP-2 id. */
export function venueName(venue: string): string {
  return TRADING_VENUES.find((v) => v.venue === venue)?.name ?? 'The venue';
}

export interface VenueWallet {
  readonly row: ManagedWalletRow;
  /** Its account on the venue. */
  readonly account: string;
}

export interface VenueWalletOptions {
  /** Refuse a wallet that is paused, or whose workspace is, with this text or the usual one. */
  readonly unpaused?: { readonly message?: string } | undefined;
}

const ADDRESS_KIND = { eip155: 'EVM', solana: 'Solana', arch: 'Arch' } as const;

/** The active wallet with its account on the venue. */
export async function venueWallet(
  agents: Pick<AgentsRepository, 'wallet' | 'activation'>,
  ctx: TenantContext,
  walletId: string,
  venue: TradingVenue,
  options: VenueWalletOptions = {},
): Promise<VenueWallet> {
  const row = await agents.wallet(ctx, walletId);
  if (!row) throw new NotFoundError('Wallet not found');
  if (row.state !== 'active') throw new WalletStateError('This wallet is not active yet');
  const account = venueAccount(venue, row);
  if (account === null) throw new WalletStateError(`This wallet has no ${ADDRESS_KIND[venue.accountFamily]} address`);
  if (options.unpaused) {
    const activation = await agents.activation(ctx);
    if (row.pausedAt || activation?.pausedAt) throw new WalletPausedError(options.unpaused.message);
  }
  return { row, account };
}
