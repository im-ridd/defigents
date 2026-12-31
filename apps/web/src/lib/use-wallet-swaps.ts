'use client';

import type { SwapOrderView } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { swapStatus } from './agents-swap.ts';
import { api } from './api.ts';
import { errorMessage } from './passkeys.ts';
import { cacheKey, useApiData } from './use-api-data.ts';

/** While a swap is on its way they are read again this often; while orders only wait, less often. */
const POLL_MS = 5000;
const POLL_ARMED_MS = 30_000;

export interface WalletSwaps {
  readonly swaps: readonly SwapOrderView[] | undefined;
  readonly error: unknown;
  readonly cancelError: string | null;
  readonly cancel: (swap: SwapOrderView) => Promise<void>;
}

/**
 * The swaps of a managed wallet (Agents 3-8c), read again while one is live; one that has not reached the chain yet can
 * be cancelled. `onSettled` is called when one finished: the balances moved.
 */
export function useWalletSwaps(tenantId: string, walletId: string, onSettled: () => Promise<void>): WalletSwaps {
  const load = useCallback(() => api.swaps(tenantId, walletId), [tenantId, walletId]);
  const { data, error, reload } = useApiData(load, cacheKey('agent-swaps', tenantId, walletId));
  const [cancelError, setCancelError] = useState<string | null>(null);
  const swaps = data?.swaps;
  const live = swaps?.filter((s) => !swapStatus(s.status).done).length ?? 0;
  const armed = swaps?.filter((s) => s.status === 'armed').length ?? 0;
  const before = useRef(live);
  useEffect(() => {
    // Fewer live than before: one finished, so the balances moved.
    if (live < before.current) onSettled().catch(() => undefined);
    before.current = live;
    if (live === 0) return undefined;
    const timer = setInterval(
      () => {
        reload().catch(() => undefined);
      },
      live > armed ? POLL_MS : POLL_ARMED_MS,
    );
    return () => {
      clearInterval(timer);
    };
  }, [live, armed, reload, onSettled]);
  const cancel = async (swap: SwapOrderView): Promise<void> => {
    setCancelError(null);
    try {
      await api.cancelSwap(tenantId, walletId, swap.id);
      await reload();
    } catch (failure) {
      setCancelError(errorMessage(failure));
    }
  };
  return { swaps, error, cancelError, cancel };
}
