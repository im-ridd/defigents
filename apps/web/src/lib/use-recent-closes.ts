'use client';

import type { ManagedWalletView, TradeHistoryResponse } from '@defigents/api-contract';
import { useMemo } from 'react';
import { recentCloses, type RecentCloses } from './perp-history.ts';
import { useApiDataList, type ApiRequest } from './use-api-data.ts';
import { usePerpPlaces } from './use-perp-places.ts';
import { useReloadOnChange } from './use-reload-on-change.ts';

/** The last positions these wallets closed on every exchange, read again when the number of open ones changes. */
export function useRecentCloses(
  tenantId: string,
  wallets: readonly ManagedWalletView[],
  openPositions: number | undefined,
): RecentCloses {
  const places = usePerpPlaces(tenantId, wallets);
  const requests = useMemo(
    () =>
      places.map(({ calls }): ApiRequest<TradeHistoryResponse> => ({
        key: calls.key('history'),
        fetcher: calls.history,
      })),
    [places],
  );
  const { answers, reload } = useApiDataList(requests);
  useReloadOnChange(openPositions, reload);
  return recentCloses(
    places.map(({ wallet, venue }, i) => ({
      wallet,
      venue,
      positions: answers[i]?.data?.positions,
      failed: answers[i]?.error !== undefined,
    })),
  );
}
