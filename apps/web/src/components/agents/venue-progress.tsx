'use client';

import type { JSX } from 'react';
import { Badge, cn } from '@/components/ui.tsx';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatAgo } from '@/lib/format.ts';
import type { MoveStep, StepState, VenueMoveProgress } from '@/lib/venue-progress.ts';
import { GLASS } from './look.tsx';

/** What a screen reader says of a step. */
const SPOKEN: Readonly<Record<StepState, string>> = {
  done: 'done',
  now: 'in progress',
  next: 'not yet',
  failed: 'failed',
};

const LABEL_TONE: Readonly<Record<StepState, string>> = {
  done: 'text-zinc-300',
  now: 'font-medium text-zinc-100',
  next: 'text-zinc-500',
  failed: 'text-red-300',
};

function StepMark({ state }: Readonly<{ state: StepState }>): JSX.Element {
  if (state === 'now') {
    return (
      <span
        aria-hidden
        className="size-4 shrink-0 animate-spin rounded-full border-2 border-amber-300 border-t-transparent motion-reduce:animate-none"
      />
    );
  }
  if (state === 'next') return <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-zinc-700" />;
  const failed = state === 'failed';
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-full',
        failed ? 'bg-red-500/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300',
      )}
    >
      <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2">
        <path
          d={failed ? 'M3 3l6 6M9 3l-6 6' : 'M2.5 6.5l2.5 2.5 4.5-5.5'}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

function Step({ step, chain }: Readonly<{ step: MoveStep; chain: string }>): JSX.Element {
  const link = step.txHash === null ? undefined : explorerTxUrl(chain, step.txHash, '');
  return (
    <li className="flex items-center gap-2.5 text-sm">
      <StepMark state={step.state} />
      <span className={cn('min-w-0 break-words', LABEL_TONE[step.state])}>
        {step.label}
        <span className="sr-only">: {SPOKEN[step.state]}</span>
      </span>
      {link ? (
        <a href={link} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-emerald-400 hover:underline">
          Explorer
        </a>
      ) : null}
    </li>
  );
}

/** The deposits to the venues and the withdrawals from them that are under way, step by step (ADR 0052). */
export function VenueProgress({ moves }: Readonly<{ moves: readonly VenueMoveProgress[] }>): JSX.Element | null {
  if (moves.length === 0) return null;
  return (
    <ul className="space-y-3" aria-label="Deposits and withdrawals under way">
      {moves.map((m) => (
        <li key={m.id} role="status" className={cn(GLASS, 'space-y-3 p-4')}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <p className="font-medium text-zinc-100">
              {m.title} <span className="text-zinc-400 tabular-nums">· {m.amount}</span>
            </p>
            <Badge tone={m.badge.tone}>{m.badge.label}</Badge>
          </div>
          <ol className="space-y-2">
            {m.steps.map((s) => (
              <Step key={s.label} step={s} chain={m.chain} />
            ))}
          </ol>
          <p className="text-xs text-zinc-500">
            Started {formatAgo(m.sentAt)}. {m.note}
          </p>
        </li>
      ))}
    </ul>
  );
}
