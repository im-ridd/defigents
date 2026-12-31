'use client';

import type { JSX } from 'react';
import { useCopy } from '@/lib/use-copy.ts';
import { cn } from './ui.tsx';

const SHEETS = 'M9 9h10v10H9zM5 15V5h10';
const CHECK = 'M5 12.5l4.5 4.5L19 7.5';

/** The small button beside a shortened address: it copies all of it, and becomes a check for a moment. */
export function CopyButton({
  text,
  what = 'address',
  className,
}: Readonly<{ text: string; what?: string; className?: string }>): JSX.Element {
  const { copied, copy } = useCopy(text);
  const label = copied ? 'Copied' : `Copy ${what}`;
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      title={label}
      // Larger under the finger than to the eye.
      className={cn(
        'relative inline-flex size-5 shrink-0 items-center justify-center rounded align-middle transition after:absolute after:-inset-2 hover:bg-strong hover:text-ink',
        copied ? 'text-accent' : 'text-mute',
        className,
      )}
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={copied ? CHECK : SHEETS} />
      </svg>
    </button>
  );
}
