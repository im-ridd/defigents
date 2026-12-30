import type { JSX, ReactNode } from 'react';
import { daysSince } from '@/lib/airdrops.ts';

/** A line of a card's list: label on the left, value on the right. */
export function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-sub">{label}</dt>
      <dd className="min-w-0 text-right break-words text-ink tabular-nums">{children}</dd>
    </div>
  );
}

/** The lines of a list, a thin line between them. */
export function RowList({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <dl className="divide-y divide-line text-sm">{children}</dl>;
}

/** What a value rests on, under it: its day, its source, what it leaves out. */
export function Under({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <span className="block text-xs text-mute">{children}</span>;
}

export function External({ href, children }: Readonly<{ href: string; children: ReactNode }>): JSX.Element {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
      {children}
    </a>
  );
}

/** A part of what is folded: its title is smaller than the sections' of the page. */
export function Part({
  title,
  hint,
  children,
}: Readonly<{ title: string; hint?: ReactNode; children: ReactNode }>): JSX.Element {
  return (
    <section className="min-w-0">
      <h3 className="mb-2 text-sm font-semibold text-ink">{title}</h3>
      {hint ? <p className="mb-2 text-sm text-sub">{hint}</p> : null}
      {children}
    </section>
  );
}

/** "today", "yesterday", "12 days ago". */
export function agoLabel(iso: string, now: Date): string {
  const days = daysSince(iso, now);
  if (days === 0) return 'today';
  return days === 1 ? 'yesterday' : `${String(days)} days ago`;
}
