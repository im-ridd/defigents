import type { ChainPartView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { useMoney } from '@/lib/money.tsx';
import { Change } from '../smart-money/figures.tsx';

/** What the panels of the mood's figures are made of. */

export function Explain({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <p className="text-sm text-sub">{children}</p>;
}

/** A month of a figure, scaled to its own low and high so the moves show. */
export function MonthLine({ history }: Readonly<{ history: readonly { value: string }[] }>): JSX.Element | null {
  if (history.length < 2) return null;
  const values = history.map((h) => Number(h.value));
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values
    .map((v, i) => `${String((i / (values.length - 1)) * 100)},${String(38 - ((v - low) / span) * 36)}`)
    .join(' ');
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label="Last month">
      <polyline
        points={points}
        fill="none"
        className="stroke-accent"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** "+0.5% in 24 hours · −2.1% in 7 days": the changes there are to tell. */
export function Changes({
  changes,
  places = 1,
}: Readonly<{ changes: readonly { over: string; value: string | null }[]; places?: number }>): JSX.Element | null {
  const read = changes.filter((c) => c.value !== null);
  if (read.length === 0) return null;
  return (
    <p className="text-sm text-sub">
      {read.map((c, i) => (
        <span key={c.over}>
          {i > 0 ? ' · ' : null}
          <Change value={c.value} places={places} /> in {c.over}
        </span>
      ))}
    </p>
  );
}

/** Names with their USD and how much it moved in a week. */
export function MoneyRows({
  rows,
}: Readonly<{ rows: readonly { name: string; valueUsd: string; change7d: string | null }[] }>): JSX.Element | null {
  const money = useMoney();
  if (rows.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.name} className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
          <span className="truncate text-sub">{r.name}</span>
          <span className="shrink-0">
            {money.format(r.valueUsd, 'compact')}{' '}
            <span className="text-xs">
              {r.change7d === null ? null : (
                <>
                  <Change value={r.change7d} places={1} /> <span className="text-mute">7d</span>
                </>
              )}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export const chainRows = (
  chains: readonly ChainPartView[],
): { name: string; valueUsd: string; change7d: string | null }[] =>
  chains.map(({ chain, valueUsd, change7d }) => ({ name: chain, valueUsd, change7d }));
