'use client';

import { useEffect, useRef, useState, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { reloadAllData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

/**
 * When the page reloads after a click: the worker needs a few seconds per wallet for balances and
 * a little more for new transactions.
 */
const RELOAD_AFTER_MS = [15_000, 45_000] as const;

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'wait'; seconds: number } | { kind: 'failed' };

function label(state: State): string {
  switch (state.kind) {
    case 'busy':
      return 'Refreshing balances, prices and transactions…';
    case 'wait':
      return `Refreshed moments ago: try again in ${String(state.seconds)} s`;
    case 'failed':
      return 'Could not refresh: try again later';
    case 'idle':
      return 'Refresh balances, prices and transactions';
  }
}

/**
 * The refresh button of the header: asks the worker for fresh balances, prices and new
 * transactions of the workspace (or of the wallet picked), then reloads the page's data twice
 * while they arrive. Heavy readings (yields, protocols, past prices) keep their own schedule.
 */
export function RefreshButton(): JSX.Element | null {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );

  if (!tenant) return null;

  const later = (ms: number, run: () => void): void => {
    timers.current.push(setTimeout(run, ms));
  };

  const refresh = async (): Promise<void> => {
    setState({ kind: 'busy' });
    try {
      const answer = await api.refresh(tenant.id, walletId === undefined ? {} : { walletId });
      if (!answer.queued) {
        setState({ kind: 'wait', seconds: answer.retryAfterSeconds });
        later(4000, () => {
          setState({ kind: 'idle' });
        });
        return;
      }
      const [first, second] = RELOAD_AFTER_MS;
      later(first, () => void reloadAllData());
      later(second, () => {
        void reloadAllData().finally(() => {
          setState({ kind: 'idle' });
        });
      });
    } catch {
      setState({ kind: 'failed' });
      later(4000, () => {
        setState({ kind: 'idle' });
      });
    }
  };

  const busy = state.kind === 'busy';
  return (
    <button
      type="button"
      onClick={() => void refresh()}
      disabled={busy}
      title={label(state)}
      aria-label={label(state)}
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-lg border border-zinc-800 text-zinc-400 hover:text-zinc-100 disabled:cursor-wait',
        state.kind === 'failed' && 'text-red-300',
        state.kind === 'wait' && 'text-amber-300',
      )}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={cn('size-4', busy && 'animate-spin')}
      >
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 4v5h-5" />
      </svg>
      <span className="sr-only" aria-live="polite">
        {state.kind === 'idle' ? '' : label(state)}
      </span>
    </button>
  );
}
