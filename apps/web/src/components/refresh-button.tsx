'use client';

import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { useDismiss } from '@/components/popover.tsx';
import { cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { reloadAllData } from '@/lib/use-api-data.ts';
import type { ScanningWallet } from '@/lib/use-scan-status.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';
import { useScanning } from './scan-status.tsx';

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

/** Asks the worker for fresh data, then reloads the page's data twice while it arrives. */
function useRefresh(tenantId: string | undefined, walletId: string | undefined) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );

  const later = (ms: number, run: () => void): void => {
    timers.current.push(setTimeout(run, ms));
  };

  const refresh = async (): Promise<void> => {
    if (tenantId === undefined) return;
    setState({ kind: 'busy' });
    try {
      const answer = await api.refresh(tenantId, walletId === undefined ? {} : { walletId });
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
  return { state, refresh };
}

/** One colour at a time (classes of the same property would fight): amber while scanning or waiting. */
function buttonTone(state: State, scanning: boolean): string {
  if (state.kind === 'failed') return 'border-zinc-800 text-red-300';
  if (scanning || state.kind === 'wait')
    return 'border-amber-500/60 bg-amber-500/10 text-amber-300 hover:text-amber-200';
  return 'border-zinc-800 text-zinc-400 hover:text-zinc-100';
}

function RefreshIcon({ spinning }: Readonly<{ spinning: boolean }>): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('size-4', spinning && 'animate-spin')}
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 4v5h-5" />
    </svg>
  );
}

/** What the app is still reading, under the button, with a refresh at hand. */
function ScanPanel({
  scanning,
  state,
  onRefresh,
}: Readonly<{ scanning: readonly ScanningWallet[]; state: State; onRefresh: () => void }>): JSX.Element {
  return (
    <div
      className={cn(
        'fixed inset-x-4 top-[calc(4rem+env(safe-area-inset-top))] z-20 rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-sm shadow-xl',
        'sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-80',
      )}
    >
      <p className="font-medium text-amber-200">Still scanning</p>
      <p className="mt-1 text-xs text-zinc-400">Coins, activity and the chart fill in as it goes.</p>
      <ul className="mt-3 space-y-1.5">
        {scanning.map((w) => (
          <li key={w.id} className="break-words text-zinc-300">
            <span className="font-medium text-zinc-100">{w.label}</span> · {w.doing}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onRefresh}
        disabled={state.kind === 'busy'}
        className="mt-4 text-sm font-medium text-emerald-400 hover:text-emerald-300 disabled:cursor-wait disabled:text-zinc-500"
      >
        {state.kind === 'idle' ? 'Refresh now' : label(state)}
      </button>
    </div>
  );
}

/**
 * The refresh button of the header, for the operator only (it spends the providers' budget everybody
 * shares; the others see the scans under the header): asks the worker for fresh balances, prices and
 * new transactions of the workspace (or of the wallet picked), then reloads the page's data twice
 * while they arrive. Heavy readings (yields, protocols, past prices) keep their own schedule.
 * While wallets are still being scanned it turns amber and spins, and a click shows what is being read.
 */
export function RefreshButton(): JSX.Element | null {
  const { me, tenant } = useSession();
  const walletId = useSelectedWallet();
  const { state, refresh } = useRefresh(tenant?.id, walletId);
  const scanning = useScanning();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useDismiss(ref, open, close);

  if (!tenant || !me.operator) return null;
  const busy = state.kind === 'busy';
  const scanningNow = scanning.length > 0;
  const title = scanningNow ? 'Still scanning: see what is being read' : label(state);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          if (scanningNow) setOpen(!open);
          else void refresh();
        }}
        disabled={busy && !scanningNow}
        title={title}
        aria-label={title}
        aria-expanded={scanningNow ? open : undefined}
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-lg border disabled:cursor-wait',
          buttonTone(state, scanningNow),
        )}
      >
        <RefreshIcon spinning={busy || scanningNow} />
        <span className="sr-only" aria-live="polite">
          {state.kind === 'idle' ? '' : label(state)}
        </span>
      </button>
      {scanningNow && open ? <ScanPanel scanning={scanning} state={state} onRefresh={() => void refresh()} /> : null}
    </div>
  );
}
