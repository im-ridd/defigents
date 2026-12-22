'use client';

import type { PnlResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

/** The page's own requests go first: the profit and loss would slow them down in the database. */
const WARMUP_DELAY_MS = 3000;

/**
 * Works the profit and loss out shortly after the app opens (for the wallets in view), so a coin's
 * page and Analytics have it at once: the first time it takes a few seconds on the server.
 */
export function PnlWarmup(): null {
  const { tenant } = useSession();
  const selected = useSelectedWallet();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setReady(true);
    }, WARMUP_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  usePnl(ready ? tenant?.id : undefined, selected);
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
