'use client';

import type { AgentOperationView } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.ts';
import { cacheKey, reloadAllData, useApiData } from './use-api-data.ts';
import { usePoll, useReloadSoon } from './use-poll.ts';
import { changesLeft, venueMoves, type VenueMoveLine } from './venue-progress.ts';

/** While a move is under way it is read again this often. */
const POLL_MS = 5000;
/** The worker reads the wallet and its account whole once a move arrived: it lands some seconds later. */
const AFTER_ARRIVAL_MS = [10_000, 30_000] as const;

/** While a line shows, how often its time is looked at again: it goes away by itself. */
const CLOCK_MS = 5000;

const NONE: readonly AgentOperationView[] = [];

/**
 * The deposits and withdrawals of a wallet that are under way, followed while its page is open; what
 * the page shows is read again at each step of theirs. `reload` after a new one was asked.
 */
export function useVenueMoves(
  tenantId: string,
  walletId: string,
): { moves: readonly VenueMoveLine[]; reload: () => Promise<void> } {
  const load = useCallback(() => api.agentOperations(tenantId), [tenantId]);
  const { data, reload } = useApiData(load, cacheKey('agent-operations', tenantId));
  const operations = data?.operations ?? NONE;
  const left = operations
    .filter((o) => o.walletId === walletId && o.kind !== 'transfer')
    .reduce((sum, o) => sum + changesLeft(o), 0);
  const reloadSoon = useReloadSoon(reloadAllData, AFTER_ARRIVAL_MS);
  const before = useRef(left);
  useEffect(() => {
    if (left < before.current) reloadSoon();
    before.current = left;
  }, [left, reloadSoon]);
  usePoll(reload, POLL_MS, left > 0);
  const [now, setNow] = useState(() => Date.now());
  const moves = venueMoves(operations, walletId, now);
  const tick = useCallback(() => {
    setNow(Date.now());
    return Promise.resolve();
  }, []);
  usePoll(tick, CLOCK_MS, moves.length > 0);
  return { moves, reload };
}
