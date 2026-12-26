'use client';

import type { ManagedWalletView, TradeOrdersResponse, VenueAccountResponse } from '@defigents/api-contract';
import { useCallback, useMemo } from 'react';
import { isFunded, type PerpRead } from './open-perps.ts';
import { useApiDataList, type ApiRequest } from './use-api-data.ts';
import { usePoll } from './use-poll.ts';
import { venueApi, type VenueApi } from './venue-api.ts';
import { hasAccount, PERP_VENUES, type PerpVenue } from './venues.ts';

/** As often as the pages of the exchanges that count the readings strictly. */
const POLL_MS = 15_000;
const VENUES: readonly PerpVenue[] = Object.values(PERP_VENUES);

interface Place {
  readonly wallet: ManagedWalletView;
  readonly venue: PerpVenue;
  readonly calls: VenueApi;
}

/**
 * The accounts of these wallets on every exchange, with their orders where there are funds. Those
 * with funds are read again and again while `live`; the empty ones once, for nothing changes there.
 */
export function useOpenPerps(
  tenantId: string,
  wallets: readonly ManagedWalletView[],
  live: boolean,
): readonly PerpRead[] {
  const places = useMemo(
    () =>
      wallets
        .filter((w) => w.state === 'active')
        .flatMap((wallet) =>
          VENUES.filter((venue) => hasAccount(venue, wallet)).map((venue): Place => ({
            wallet,
            venue,
            calls: venueApi(tenantId, wallet.id, venue.slug),
          })),
        ),
    [tenantId, wallets],
  );
  const accountRequests = useMemo(
    () =>
      places.map(({ calls }): ApiRequest<VenueAccountResponse> => ({
        key: calls.key('account'),
        fetcher: calls.account,
      })),
    [places],
  );
  const accounts = useApiDataList(accountRequests);
  const funded = places.filter((_, i) => {
    const account = accounts.answers[i]?.data;
    return account !== undefined && isFunded(account);
  });
  // As one text: the same accounts at the next reading are the same requests.
  const fundedKeys = funded.map(({ calls }) => calls.key('account')).join('\n');
  const orderRequests = useMemo(() => {
    const keys = new Set(fundedKeys.split('\n'));
    return places
      .filter(({ calls }) => keys.has(calls.key('account')))
      .map(({ calls }): ApiRequest<TradeOrdersResponse> => ({ key: calls.key('orders'), fetcher: calls.orders }));
  }, [places, fundedKeys]);
  const orders = useApiDataList(orderRequests);

  const { reload: reloadAccounts } = accounts;
  const { reload: reloadOrders } = orders;
  const poll = useCallback(async (): Promise<void> => {
    await Promise.all([reloadAccounts(new Set(fundedKeys.split('\n'))), reloadOrders()]);
  }, [reloadAccounts, reloadOrders, fundedKeys]);
  usePoll(poll, POLL_MS, live && fundedKeys !== '');

  const ordersOf = new Map(orderRequests.map(({ key }, i) => [key, orders.answers[i]?.data?.orders]));
  return places.map(({ wallet, venue, calls }, i) => ({
    wallet,
    venue,
    account: accounts.answers[i]?.data,
    failed: accounts.answers[i]?.error !== undefined,
    orders: ordersOf.get(calls.key('orders')),
  }));
}
