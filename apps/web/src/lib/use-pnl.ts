'use client';

import type { PnlResponse } from '@defigents/api-contract';
import { useCallback } from 'react';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';

/** The profit and loss of the coins (Fase 4b), shared by the home, a coin's page and Analytics. */
export function usePnl(tenantId: string | undefined, walletId: string | undefined): ApiData<PnlResponse | undefined> {
  const load = useCallback(
    () => (tenantId ? api.pnl(tenantId, { walletId }) : Promise.resolve(undefined)),
    [tenantId, walletId],
  );
  return useApiData(load, cacheKey('pnl', tenantId, walletId));
}
