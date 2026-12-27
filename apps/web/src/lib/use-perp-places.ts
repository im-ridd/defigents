'use client';

import type { ManagedWalletView } from '@defigents/api-contract';
import { useMemo } from 'react';
import type { PerpPlace } from './open-perps.ts';
import { venueApi, type VenueApi } from './venue-api.ts';
import { hasAccount, PERP_VENUES, type PerpVenue } from './venues.ts';

const VENUES: readonly PerpVenue[] = Object.values(PERP_VENUES);

/** An exchange a wallet can have an account on, with what can be asked of it. */
export interface CallablePlace extends PerpPlace {
  readonly calls: VenueApi;
}

/** Every exchange of every active wallet: the same list while the wallets are the same. */
export function usePerpPlaces(tenantId: string, wallets: readonly ManagedWalletView[]): readonly CallablePlace[] {
  return useMemo(
    () =>
      wallets
        .filter((w) => w.state === 'active')
        .flatMap((wallet) =>
          VENUES.filter((venue) => hasAccount(venue, wallet)).map((venue): CallablePlace => ({
            wallet,
            venue,
            calls: venueApi(tenantId, wallet.id, venue.slug),
          })),
        ),
    [tenantId, wallets],
  );
}
