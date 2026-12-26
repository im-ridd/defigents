'use client';

import type { PortfolioResponse, WalletLookResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.ts';
import { arrivals, lookEffect, type SeenArrival } from './live-wallet.ts';
import { reloadAllData } from './use-api-data.ts';
import { usePoll, useReloadSoon } from './use-poll.ts';

/** How often a wallet in view is looked at. */
const LOOK_MS = 10_000;
/** New balances are stored when the look answers; their transactions land some seconds later. */
const AFTER_MOVE_MS = [15_000, 45_000] as const;
/** Looks in a row without an answer before the page says it is not live. */
const MISSES_BEFORE_OFF = 3;
/** How long an arrival stays announced once confirmed. */
const ANNOUNCED_MS = 20_000;
const MAX_ANNOUNCED = 3;

/** `starting` until the first look answers. */
export type LiveState = 'starting' | 'live' | 'off';

export interface LiveWallet {
  readonly state: LiveState;
  /** How many looks are over: answered by the chains, or given up on once none answers. */
  readonly looks: number;
  /** Looks now; `full` also reads every network whole (something may be on its way). */
  readonly look: (full: boolean) => Promise<void>;
}

/**
 * Keeps the page of a managed wallet live while it is in view (ADR 0052): the worker compares the
 * chains with the stored balances every few seconds, and the page reads its data again when they
 * moved, or `onPriced` when only the prices did. `onPriced` must be stable.
 */
export function useLiveWallet(tenantId: string, walletId: string, onPriced: () => Promise<unknown>): LiveWallet {
  const [state, setState] = useState<LiveState>('starting');
  const [looks, setLooks] = useState(0);
  const last = useRef<WalletLookResponse | undefined>(undefined);
  const misses = useRef(0);
  const reloadMoved = useReloadSoon(reloadAllData, AFTER_MOVE_MS);

  const look = useCallback(
    async (full: boolean): Promise<void> => {
      const answer = await api.lookAtWallet(tenantId, walletId, { full }).catch(() => undefined);
      misses.current = answer?.live === true ? 0 : misses.current + 1;
      const off = misses.current >= MISSES_BEFORE_OFF;
      if (misses.current === 0) setState('live');
      else if (off) setState('off');
      if (misses.current === 0 || off) setLooks((n) => n + 1);
      if (answer === undefined || answer.holdings === null) return;
      const effect = lookEffect(last.current, answer);
      last.current = answer;
      if (effect === 'moved') reloadMoved();
      if (effect === 'priced') await onPriced();
    },
    [tenantId, walletId, onPriced, reloadMoved],
  );
  const lookAgain = useCallback(() => look(false), [look]);

  // Just opened: something may have come in on any network since the last hourly round.
  useEffect(() => {
    look(true).catch(() => undefined);
  }, [look]);
  usePoll(lookAgain, LOOK_MS, true);
  return { state, looks, look };
}

/**
 * What came into the wallet while its page is open: announced until a later look (`looks`) confirms
 * it, and for some seconds more.
 */
export function useArrivals(portfolio: PortfolioResponse | undefined, looks: number): readonly SeenArrival[] {
  const [seen, setSeen] = useState(portfolio);
  const [announced, setAnnounced] = useState<readonly SeenArrival[]>([]);
  // Derived from the portfolio that changed: adjusted while rendering, not in an effect.
  if (portfolio !== undefined && portfolio !== seen) {
    setSeen(portfolio);
    const fresh = seen === undefined ? [] : arrivals(seen, portfolio).map((a) => ({ ...a, look: looks }));
    if (fresh.length > 0) setAnnounced([...fresh, ...announced].slice(0, MAX_ANNOUNCED));
  }
  const lastConfirmed = Math.max(-1, ...announced.filter((a) => looks > a.look).map((a) => a.look));
  useEffect(() => {
    if (lastConfirmed < 0) return undefined;
    const timer = setTimeout(() => {
      setAnnounced((now) => now.filter((a) => a.look > lastConfirmed));
    }, ANNOUNCED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [lastConfirmed]);
  return announced;
}
