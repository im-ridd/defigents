'use client';

import type { AgentOperationView } from '@defigents/api-contract';
import { useCallback, useEffect, useRef } from 'react';
import { api } from './api.ts';
import { cacheKey, reloadAllData, useApiData } from './use-api-data.ts';
import { usePoll, useReloadSoon } from './use-poll.ts';
import { changesLeft, venueMoves, type VenueMoveProgress } from './venue-progress.ts';

/** While a move is under way it is read again this often. */
const POLL_MS = 5000;
/** The worker reads the wallet and its account whole once a move arrived: it lands some seconds later. */
const AFTER_ARRIVAL_MS = [10_000, 30_000] as const;

const NONE: readonly AgentOperationView[] = [];

/**
 * The deposits and withdrawals of a wallet that are under way, followed while its page is open; what
 * the page shows is read again at each step of theirs. `reload` after a new one was asked.
 */
export function useVenueMoves(
  tenantId: string,
  wallet: { readonly id: string; readonly name: string },
): { moves: readonly VenueMoveProgress[]; reload: () => Promise<void> } {
  const load = useCallback(() => api.agentOperations(tenantId), [tenantId]);
  const { data, reload } = useApiData(load, cacheKey('agent-operations', tenantId));
  const operations = data?.operations ?? NONE;
  const left = operations
    .filter((o) => o.walletId === wallet.id && o.kind !== 'transfer')
    .reduce((sum, o) => sum + changesLeft(o), 0);
  const reloadSoon = useReloadSoon(reloadAllData, AFTER_ARRIVAL_MS);
  const before = useRef(left);
  useEffect(() => {
    if (left < before.current) reloadSoon();
    before.current = left;
  }, [left, reloadSoon]);
  usePoll(reload, POLL_MS, left > 0);
  return { moves: venueMoves(operations, wallet), reload };
}
