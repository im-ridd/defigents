import type { JSX, ReactNode } from 'react';
import { daysSince } from '@/lib/airdrops.ts';

/** A line of a card's list: label on the left, value on the right. */
export function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="shrink-0 text-zinc-400">{label}</dt>
      <dd className="min-w-0 text-right text-zinc-100">{children}</dd>
    </div>
  );
}

/** "today", "yesterday", "12 days ago". */
export function agoLabel(iso: string, now: Date): string {
  const days = daysSince(iso, now);
  if (days === 0) return 'today';
  return days === 1 ? 'yesterday' : `${String(days)} days ago`;
}
