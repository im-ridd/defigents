'use client';

import type { JSX, ReactNode } from 'react';
import { formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { Empty } from '@/components/ui.tsx';

/** One part of the whole: what it is, what it is worth, its share. */
export interface SharePart {
  readonly key: string;
  readonly label: ReactNode;
  readonly valueUsd: string;
  /** Percent of the total. */
  readonly share: string;
}

/**
 * Parts of the portfolio as thin bars against the whole (100%), one hue: the label, the share and
 * the value as text, so the bar only shows the proportion. Values in the currency chosen on the total.
 */
export function ShareList({ parts }: Readonly<{ parts: readonly SharePart[] }>): JSX.Element {
  const money = useMoney();
  if (parts.length === 0) return <Empty>Nothing valued yet.</Empty>;
  return (
    <ul className="space-y-3">
      {parts.map((part) => (
        <li key={part.key}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink">{part.label}</span>
            <span className="shrink-0 tabular-nums">
              <span className="font-medium text-ink">{formatPercent(part.share)}</span>
              <span className="ml-2 text-xs text-mute">{money.format(part.valueUsd)}</span>
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-strong">
            <div
              className="h-1.5 rounded-full bg-accent"
              style={{ width: `${String(Math.min(100, Math.max(1, Number(part.share))))}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
