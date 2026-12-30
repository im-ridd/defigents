import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatPrice } from '@/lib/format.ts';
import { exitTrack, type ExitMark, type ExitTrack, type OpenRow } from '@/lib/open-perps.ts';

function exitText(label: string, exit: Exclude<ExitMark, 'none'>): string {
  return `${label} ${exit.price === null ? 'on' : formatPrice(exit.price)}`;
}

/** What protects the position, in one line: its stop and take profit, or that it has no stop. */
export function ExitsLine({ exits }: Readonly<{ exits: NonNullable<OpenRow['exits']> }>): JSX.Element {
  const { stop, target } = exits;
  return (
    <>
      {stop === 'none' ? <span className="text-warn">No stop loss</span> : exitText('SL', stop)}
      {target === 'none' ? null : ` · ${exitText('TP', target)}`}
    </>
  );
}

/** The way from the stop to the target: a tick where the position was opened, a dot where the price is. */
export function Track({ track }: Readonly<{ track: ExitTrack }>): JSX.Element {
  const { entry, now, ahead } = track;
  const fill = ahead ? 'bg-gain' : 'bg-loss';
  return (
    <div aria-hidden className="relative mx-1 h-3">
      <span className="absolute inset-x-0 top-1 h-1 rounded-full bg-strong" />
      <span
        className={cn('absolute top-1 h-1', fill)}
        style={{ left: `${String(Math.min(entry, now))}%`, width: `${String(Math.abs(now - entry))}%` }}
      />
      <span className="absolute top-0.5 h-2 w-0.5 -translate-x-1/2 bg-ink" style={{ left: `${String(entry)}%` }} />
      <span
        className={cn('absolute top-0 size-3 -translate-x-1/2 rounded-full ring-2 ring-page', fill)}
        style={{ left: `${String(now)}%` }}
      />
    </div>
  );
}

/** Where the price is between the stop and the target; without one of them, which one there is. */
export function StopToTarget({ row, className }: Readonly<{ row: OpenRow; className?: string }>): JSX.Element {
  const { exits } = row;
  if (exits === undefined) return <span className={className} />;
  const { stop, target } = exits;
  const track = exitTrack(row);
  return (
    <div className={className}>
      {track === null ? null : <Track track={track} />}
      <p className={cn('flex justify-between gap-3 text-xs text-sub tabular-nums', track === null ? '' : 'mt-1')}>
        {stop === 'none' ? <span className="text-warn">No stop loss</span> : <span>{exitText('Stop', stop)}</span>}
        {target === 'none' ? null : <span>{exitText('Target', target)}</span>}
      </p>
    </div>
  );
}
