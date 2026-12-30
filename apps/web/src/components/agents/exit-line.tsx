import type { JSX } from 'react';
import { formatDateTime, formatPrice, signedUsd } from '@/lib/format.ts';
import type { LinkedExit } from '@/lib/position.ts';
import { pnlTone } from './risk-reward.tsx';

const EXIT_LABEL: Readonly<Record<LinkedExit['kind'], string>> = {
  'take-profit': 'TP',
  limit: 'Limit close',
  stop: 'SL',
  trailing: 'Trailing SL',
  breakeven: 'Break-even SL',
  'time-exit': 'Close',
};

/** Where an exit fires: its price, or its moment. */
export function whereText(exit: LinkedExit): string {
  if (exit.kind === 'time-exit') return `at ${formatDateTime(exit.closeAt)}`;
  return exit.price === null ? 'waiting for its stop' : formatPrice(exit.price);
}

/** The part of the position it closes, when that is not all of it, and whether it is on its way. */
function notesOf(exit: LinkedExit): string {
  const share = exit.share < 100 ? ` · ${String(exit.share)}%` : '';
  const state = exit.moving ? ' · moving…' : '';
  return `${share}${exit.idle ? ' · backup' : ''}${state}`;
}

/** An exit of a position on one line: where it fires, for how much of it, and what it gives. */
export function ExitLine({ exit }: Readonly<{ exit: LinkedExit }>): JSX.Element {
  return (
    <p className="flex items-baseline justify-between gap-3">
      <span className="text-sub">
        {EXIT_LABEL[exit.kind]} <span className="text-ink tabular-nums">{whereText(exit)}</span>
        <span className="tabular-nums">{notesOf(exit)}</span>
      </span>
      <span className={`tabular-nums ${pnlTone(exit.pnl)}`}>{exit.pnl === null ? '' : signedUsd(exit.pnl)}</span>
    </p>
  );
}
