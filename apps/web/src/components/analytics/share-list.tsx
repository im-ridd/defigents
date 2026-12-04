'use client';

import type { JSX, ReactNode } from 'react';
import { formatPercent } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';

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
  if (parts.length === 0) return <p className="text-sm text-zinc-500">Nothing valued yet.</p>;
  return (
    <ul className="space-y-3">
      {parts.map((part) => (
        <li key={part.key}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-zinc-200">{part.label}</span>
            <span className="shrink-0 tabular-nums">
              <span className="font-medium text-zinc-100">{formatPercent(part.share)}</span>
              <span className="ml-2 text-xs text-zinc-500">{money.format(part.valueUsd)}</span>
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-zinc-800">
            <div
              className="h-1.5 rounded-full bg-[#10b981]"
              style={{ width: `${String(Math.min(100, Math.max(1, Number(part.share))))}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
