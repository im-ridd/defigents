import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import type { StatusLine } from '@/lib/venue-progress.ts';

const TONE: Readonly<Record<StatusLine['state'], string>> = {
  busy: 'text-zinc-300',
  done: 'text-emerald-300',
  warn: 'text-amber-300',
  failed: 'text-red-300',
};
const MARK_PATH = { done: 'M3 8.5l3.5 3.5L13 4.5', warn: 'M8 3v6M8 12.5v.5', failed: 'M4 4l8 8M12 4l-8 8' } as const;

function Mark({ state }: Readonly<{ state: StatusLine['state'] }>): JSX.Element {
  if (state === 'busy') {
    return (
      <span
        aria-hidden
        className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent motion-reduce:animate-none"
      />
    );
  }
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={MARK_PATH[state]} />
    </svg>
  );
}

/** Money on its way, one line each: it follows what happens, and goes away once it is over (ADR 0052). */
export function StatusLines({ lines }: Readonly<{ lines: readonly StatusLine[] }>): JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <ul role="status" className="space-y-1.5" aria-label="Money on its way">
      {lines.map(({ id, state, text }) => (
        <li key={id} className={cn('flex items-center justify-center gap-2 text-sm tabular-nums', TONE[state])}>
          <Mark state={state} />
          <span className="min-w-0 break-words">{text}</span>
        </li>
      ))}
    </ul>
  );
}
