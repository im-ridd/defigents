import type { BotStatus, BotView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Badge, cn } from '@/components/ui.tsx';
import { waitingEntries, type WaitingEntry } from '@/lib/bots.ts';
import { formatPrice, formatUsd } from '@/lib/format.ts';
import { percentOf, signedPercent, tone } from '@/lib/pnl.ts';

const STATUS: Readonly<Record<BotStatus, { label: string; tone: 'good' | 'warn' | 'neutral' }>> = {
  running: { label: 'Running', tone: 'good' },
  paused: { label: 'Paused', tone: 'warn' },
  stopped: { label: 'Stopped', tone: 'neutral' },
};

/** Real funds or simulated ones, the bot's status, and whether its strategy's version was retired. */
export function BotBadges({ bot }: Readonly<{ bot: BotView }>): JSX.Element {
  const status = STATUS[bot.status];
  return (
    <>
      {bot.mode === 'live' ? <Badge tone="bad">Live</Badge> : <Badge>Paper</Badge>}{' '}
      <Badge tone={status.tone}>{status.label}</Badge>{' '}
      {bot.retired && bot.status !== 'stopped' ? <Badge tone="warn">Retired version</Badge> : null}
    </>
  );
}

export function signedUsd(value: number): string {
  let sign = '';
  if (value > 0) sign = '+';
  else if (value < 0) sign = '−';
  return `${sign}${formatUsd(String(Math.abs(value)))}`;
}

/** A result in USDC, green ahead and red behind; a dash before the first one. */
export function Result({ value, className }: Readonly<{ value: string | null; className?: string }>): JSX.Element {
  if (value === null) return <span className={cn('text-zinc-500', className)}>—</span>;
  return <span className={cn('tabular-nums', tone(Number(value)), className)}>{signedUsd(Number(value))}</span>;
}

/** A result as a share of the bot's budget. */
export function sharePercent(bot: BotView, value: string | null): string {
  return value === null ? '' : signedPercent(percentOf(Number(value), Number(bot.params.budget)));
}

/** The result since the start as a share of the bot's budget. */
export const resultPercent = (bot: BotView): string => sharePercent(bot, bot.result);

const SIDES = {
  long: { label: 'Buys above', color: 'text-emerald-300' },
  short: { label: 'Sells below', color: 'text-rose-300' },
} as const;

function EntryTile({ entry }: Readonly<{ entry: WaitingEntry }>): JSX.Element {
  const side = SIDES[entry.side];
  return (
    <div className="min-w-0 rounded-lg bg-zinc-950/60 p-2.5">
      <p className={cn('text-xs font-medium', side.color)}>
        {entry.price === null ? { long: 'Buys on a signal', short: 'Sells on a signal' }[entry.side] : side.label}
      </p>
      {entry.price === null ? null : (
        <p className="text-sm font-semibold text-zinc-100 tabular-nums">
          {formatPrice(entry.price)}{' '}
          <span className="text-xs font-normal text-zinc-500">{signedPercent(entry.away)}</span>
        </p>
      )}
      <p className="text-xs text-zinc-500">{entry.note}</p>
    </div>
  );
}

/** The prices a flat bot waits for, side by side. */
export function WaitingFor({ bot }: Readonly<{ bot: BotView }>): JSX.Element {
  const entries = waitingEntries(bot);
  if (entries.length === 0) return <p className="text-xs text-zinc-500">{idleText(bot)}</p>;
  return (
    <div className="grid grid-cols-2 gap-2">
      {entries.map((entry) => (
        <EntryTile key={entry.side} entry={entry} />
      ))}
    </div>
  );
}

function idleText(bot: BotView): string {
  if (bot.status === 'stopped') return bot.reason ?? 'Stopped';
  if (bot.status === 'paused') return bot.reason ?? 'Paused: it opens nothing';
  return bot.price === null
    ? 'The market’s price is not available right now.'
    : 'Getting ready: it is reading the market’s history.';
}
