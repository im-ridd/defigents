import type { VenuePositionView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatPrice, formatUsd } from '@/lib/format.ts';
import { exitMarks, exitTrack } from '@/lib/open-perps.ts';
import type { ExitSides, LinkedExit } from '@/lib/position.ts';
import { whereText } from './exit-line.tsx';
import { pnlTone } from './risk-reward.tsx';
import { Track } from './stop-to-target.tsx';

const END_LABEL: Readonly<Record<LinkedExit['kind'], string>> = {
  'take-profit': 'Take profit',
  limit: 'Limit close',
  stop: 'Stop loss',
  trailing: 'Trailing stop',
  breakeven: 'Break-even stop',
  'time-exit': 'Close',
};

/** What an exit gives at its price, in words: "you lose $2.90", "you gain $9.17 on 58%". */
function outcome({ pnl, share, moving, idle }: LinkedExit): string {
  const part = share < 100 ? `on ${String(share)}%` : '';
  const verb = (pnl ?? 0) < 0 ? 'lose' : 'gain';
  const gives = pnl === null ? '' : `you ${verb} ${formatUsd(String(Math.abs(pnl)))}`;
  const amount = [gives, part].filter((text) => text !== '').join(' ');
  return [amount, idle ? 'backup' : '', moving ? 'moving…' : ''].filter((text) => text !== '').join(' · ');
}

/** One end of the way: what closes the position there and what each gives, the first to come on top. */
function End({
  exits,
  none,
  className,
}: Readonly<{ exits: readonly LinkedExit[]; none: ReactNode; className?: string }>): JSX.Element {
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      {none}
      {exits.map((exit) => (
        <p key={exit.id}>
          <span className={cn('font-medium', pnlTone(exit.pnl))}>{END_LABEL[exit.kind]}</span>{' '}
          <span className="text-ink">{whereText(exit)}</span>
          <span className="block text-sub">{outcome(exit)}</span>
        </p>
      ))}
    </div>
  );
}

/** A price above or under its point of the way; near an end it stays inside. */
function PointLabel({
  at,
  className,
  children,
}: Readonly<{ at: number; className: string; children: string }>): JSX.Element {
  return (
    <p
      className={cn('relative w-fit whitespace-nowrap', className)}
      style={{ left: `${String(at)}%`, transform: `translateX(-${String(at)}%)` }}
    >
      {children}
    </p>
  );
}

/**
 * An open position as a way: from its stop, on the left, to its take profit, on the right, with the
 * price it was opened at and the price now. Without one of the two there is no way to draw: the
 * prices are said in words.
 */
export function PositionWay({
  position,
  mark,
  sides,
}: Readonly<{ position: VenuePositionView; mark: string | null; sides: ExitSides }>): JSX.Element {
  const { stops, targets, timed } = sides;
  const track = exitTrack({ position, mark, exits: exitMarks(sides) });
  const entry = `Entry ${position.entryPrice === null ? '—' : formatPrice(position.entryPrice)}`;
  const now = `Now ${mark === null ? '—' : formatPrice(mark)}`;
  return (
    <div className="space-y-1.5 text-xs tabular-nums">
      {track === null ? (
        <p className="text-sm text-sub">
          {entry} <span aria-hidden>→</span> <span className="font-medium text-ink">{now}</span>
        </p>
      ) : (
        <div className="space-y-1">
          <PointLabel at={track.now} className="font-medium text-ink">
            {now}
          </PointLabel>
          <Track track={track} />
          <PointLabel at={track.entry} className="text-sub">
            {entry}
          </PointLabel>
        </div>
      )}
      <div className="flex justify-between gap-4">
        <End
          exits={[...stops, ...timed]}
          none={stops.length > 0 ? null : <p className="font-medium text-warn">No stop loss</p>}
        />
        <End
          exits={targets}
          none={targets.length > 0 ? null : <p className="text-sub">No take profit</p>}
          className="text-right"
        />
      </div>
    </div>
  );
}
