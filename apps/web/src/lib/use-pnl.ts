'use client';

import type { PnlResponse } from '@defigents/api-contract';
import { useCallback } from 'react';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

/**
 * Works the profit and loss out as soon as the app opens (for the wallets in view), so a coin's
 * page and Analytics have it at once: the first time it takes several seconds on the server.
 */
export function PnlWarmup(): null {
  const { tenant } = useSession();
  usePnl(tenant?.id, useSelectedWallet());
  return null;
}

/** The profit and loss of the coins (Fase 4b), shared by the home, a coin's page and Analytics. */
export function usePnl(tenantId: string | undefined, walletId: string | undefined): ApiData<PnlResponse | undefined> {
  const load = useCallback(
    () => (tenantId ? api.pnl(tenantId, { walletId }) : Promise.resolve(undefined)),
    [tenantId, walletId],
  );
  return useApiData(load, cacheKey('pnl', tenantId, walletId));
}
