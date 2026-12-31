'use client';

import type { AgentOperationsResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useRef } from 'react';
import { api } from './api.ts';
import { cacheKey, useApiData, type ApiData } from './use-api-data.ts';
import { changesLeft } from './venue-progress.ts';

/** While an operation can still change, they are read again this often. */
const POLL_MS = 5000;

/**
 * What the managed wallets sent, or one of them: read again while one is on its way. `onSettled` is called when one
 * finished: the balances moved.
 */
export function useAgentOperations(
  tenantId: string,
  walletId: string | undefined,
  onSettled: () => Promise<void>,
): Pick<ApiData<AgentOperationsResponse>, 'error'> & {
  readonly operations: AgentOperationsResponse['operations'] | undefined;
} {
  const load = useCallback(() => api.agentOperations(tenantId), [tenantId]);
  const { data, error, reload } = useApiData(load, cacheKey('agent-operations', tenantId));
  const operations = data?.operations.filter((o) => walletId === undefined || o.walletId === walletId);
  const moving = operations?.reduce((sum, o) => sum + changesLeft(o), 0) ?? 0;
  const before = useRef(moving);
  useEffect(() => {
    // Fewer changes to come than before: one happened, so the balances moved.
    if (moving < before.current) onSettled().catch(() => undefined);
    before.current = moving;
    if (moving === 0) return undefined;
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [moving, reload, onSettled]);
  return { operations, error };
}
