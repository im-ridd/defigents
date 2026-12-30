'use client';

import type { AirdropCardResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, cn, Section, ShowMore, Stat } from '@/components/ui.tsx';
import { ValueChart, type ChartFormat, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { lastFarmedAt, parsePoints, pointsAreRead, stalePoints, weekChange } from '@/lib/farming.ts';
import { POINT_SOURCE_LABELS } from '@/lib/airdrops.ts';
import { formatAmount, formatDate, formatUsd, plural } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { agoLabel } from './rows.tsx';

const asPoints: ChartFormat = (value) => formatAmount(String(value));

/** A day of the card (`2026-12-10`) as the pages show dates. */
const day = (date: string): string => formatDate(`${date}T00:00:00Z`);

/**
 * Points typed and saved as today's (A9), without opening the tracking form: from the card and
 * from the list. Saving tracks the card as farmed if it was not tracked.
 */
export function PointsForm({
  tenantId,
  projectId,
  current,
  onSaved,
  compact = false,
}: Readonly<{
  tenantId: string;
  projectId: string;
  current: string | null;
  onSaved: () => Promise<void>;
  compact?: boolean;
}>): JSX.Element {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = (): void => {
    const points = parsePoints(text);
    if (points === null) {
      setError('Type the points as a number, like 1250.');
      return;
    }
    setBusy(true);
    setError(null);
    api
      .noteAirdropPoints(tenantId, projectId, points)
      .then(async () => {
        setText('');
        await onSaved();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      className="space-y-2"
    >
      <div className="flex gap-2">
        <input
          aria-label="Points now"
          inputMode="decimal"
          placeholder={current === null ? 'Points now' : `Now (was ${formatAmount(current)})`}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          className={cn(
            'min-w-0 flex-1 rounded-lg border border-edge bg-page px-3 text-ink placeholder:text-mute focus:border-accent focus:outline-none',
            compact ? 'py-1.5 text-sm' : 'py-2 text-sm',
          )}
        />
        <Button type="submit" busy={busy} className={compact ? 'px-3 py-1.5' : undefined}>
          Save
        </Button>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </form>
  );
}

/**
 * Where the points come from: read from the program by the wallets' addresses (A10), or noted by
 * hand from the project's dashboard.
 */
function pointsCaption(card: AirdropCardResponse): string {
  const program = card.pointsSource === null ? null : POINT_SOURCE_LABELS[card.pointsSource];
  if (card.pointsDay === null) {
    return program === null
      ? "Note them from the project's dashboard to see how they grow."
      : `Read from ${program} by your wallets' addresses, every 6 hours.`;
  }
  if (program !== null && card.pointsRead) return `Read from ${program} ${day(card.pointsDay)}`;
  return `Noted ${day(card.pointsDay)}`;
}

/** What the points came to, what farming them took and what each one cost. */
function Figures({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element {
  const change = weekChange(card, formatAmount);
  const last = lastFarmedAt(card);
  const { days, weeks } = card.farming;
  const lastText = last === null ? 'No activity yet' : `Last activity ${agoLabel(last, now)}`;
  const costs = card.costs;
  return (
    <div className="@container">
      <div className="grid grid-cols-2 gap-x-8 gap-y-5 @2xl:grid-cols-4">
        <Stat
          bare
          label="Points"
          value={card.points === null ? '—' : formatAmount(card.points)}
          hint={
            <>
              {change === null ? null : (
                <span className={cn('block', change.startsWith('+') && 'text-gain')}>{change} this week</span>
              )}
              {pointsCaption(card)}
            </>
          }
        />
        <Stat
          bare
          label="Farmed"
          value={days === 0 ? '—' : plural(days, 'day')}
          hint={days === 0 ? lastText : `In ${plural(weeks, 'week')} · ${lastText.toLowerCase()}`}
        />
        {costs ? (
          <Stat bare label="Spent" value={formatUsd(costs.totalUsd)} hint="Fees read by the app included" />
        ) : null}
        {costs?.perPointUsd ? <Stat bare label="Cost per point" value={`$${formatAmount(costs.perPointUsd)}`} /> : null}
      </div>
    </div>
  );
}

/**
 * What the workspace farmed (A9), at the top of the card: its points and how they moved this week,
 * when it last did something, what it spent, the chart of the points, and a field to note them
 * again unless they are read from the program (A10).
 */
export function MyFarming({
  tenantId,
  card,
  canEdit,
  now,
  onSaved,
}: Readonly<{
  tenantId: string;
  card: AirdropCardResponse;
  canEdit: boolean;
  now: Date;
  onSaved: () => Promise<void>;
}>): JSX.Element {
  const [hovered, setHovered] = useState<ChartPoint | null>(null);
  const points = card.pointsHistory.map((p) => ({ ts: `${p.day}T00:00:00Z`, value: p.points }));
  const stale = stalePoints(card, now);
  return (
    <Section
      title="My farming"
      hint={card.mine ? undefined : 'Check a task or note your points to start.'}
      actions={stale === null ? null : <span className="text-sm text-warn">Points not noted for {stale} days</span>}
    >
      <div className="space-y-5">
        <Figures card={card} now={now} />
        {canEdit && !pointsAreRead(card) ? (
          <div className="max-w-md">
            <PointsForm tenantId={tenantId} projectId={card.id} current={card.points} onSaved={onSaved} />
          </div>
        ) : null}
        {points.length > 1 ? (
          <div>
            <p className="mb-1 text-xs text-mute tabular-nums">
              {hovered === null
                ? 'Points over time'
                : `${formatDate(hovered.ts)} · ${formatAmount(hovered.value)} points`}
            </p>
            <ValueChart points={points} busy={false} onActive={setHovered} format={asPoints} />
          </div>
        ) : null}
      </div>
    </Section>
  );
}

/** Days of the log shown before the rest. */
const LOG_SHOWN = 7;

/** The days farmed (A9), newest first: the tasks checked and the points noted on each. */
export function FarmLog({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (card.farmLog.length === 0) return null;
  const shown = open ? card.farmLog : card.farmLog.slice(0, LOG_SHOWN);
  return (
    <Section title="History" hint="What you did, day by day.">
      <ul className="divide-y divide-line text-sm">
        {shown.map((entry) => (
          <li key={entry.day} className="flex justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block text-ink">{day(entry.day)}</span>
              {entry.tasks.length > 0 ? (
                <span className="block text-xs break-words text-sub">{entry.tasks.join(' · ')}</span>
              ) : null}
            </span>
            {entry.points === null ? null : (
              <span className="shrink-0 text-right text-ink tabular-nums">
                {formatAmount(entry.points)}
                <span className="block text-xs text-mute">points</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <ShowMore
        hidden={card.farmLog.length - LOG_SHOWN}
        open={open}
        what="days"
        onToggle={() => {
          setOpen(!open);
        }}
      />
    </Section>
  );
}
