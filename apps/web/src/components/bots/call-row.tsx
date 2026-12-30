import Link from 'next/link';
import type { JSX, ReactNode } from 'react';

/** What is there for the operator to decide, one line each; nothing without any. */
export function CallPanel({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <div className="divide-y divide-line rounded-2xl bg-panel px-4 empty:hidden sm:px-6">{children}</div>;
}

export function CallRow({
  href,
  title,
  waiting = null,
  note,
  action,
}: Readonly<{
  href: string;
  title: string;
  /** What waits for an answer now. */
  waiting?: string | null;
  note?: string;
  action: string;
}>): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4 sm:py-5">
      <div className="min-w-0 text-sm">
        <p className="font-medium text-ink">{title}</p>
        {waiting === null ? null : <p className="mt-0.5 font-medium text-warn">{waiting}</p>}
        {note === undefined ? null : <p className="mt-0.5 text-xs text-sub tabular-nums">{note}</p>}
      </div>
      <Link
        href={href}
        className="shrink-0 rounded-lg bg-strong px-4 py-2 text-sm font-medium text-ink transition hover:bg-edge"
      >
        {action}
      </Link>
    </div>
  );
}
