'use client';

import type { AirdropCardResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card, cn } from '@/components/ui.tsx';
import { ValueChart, type ChartFormat, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { lastFarmedAt, parsePoints, pointsAreRead, stalePoints, weekChange } from '@/lib/farming.ts';
import { POINT_SOURCE_LABELS } from '@/lib/airdrops.ts';
import { formatAmount, formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { agoLabel, Row } from './rows.tsx';

/** "1 day", "3 days". */
const count = (n: number, unit: string): string => `${String(n)} ${unit}${n === 1 ? '' : 's'}`;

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
            'min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none',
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

function Headline({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element {
  const change = weekChange(card, formatAmount);
  const stale = stalePoints(card, now);
  return (
    <div>
      <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">Points</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight text-zinc-50 tabular-nums">
        {card.points === null ? '—' : formatAmount(card.points)}
        {change === null ? null : <span className="ml-2 text-sm font-medium text-emerald-300">{change} this week</span>}
      </p>
      <p className="mt-1 text-xs text-zinc-500">{pointsCaption(card)}</p>
      {stale === null ? null : (
        <div className="mt-3">
          <Alert tone="warning">Points not noted for {stale} days: check the dashboard and note them.</Alert>
        </div>
      )}
    </div>
  );
}

function Figures({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element {
  const last = lastFarmedAt(card);
  const costs = card.costs;
  return (
    <dl className="divide-y divide-zinc-800 text-sm">
      <Row label="Last activity">{last === null ? 'none yet' : agoLabel(last, now)}</Row>
      <Row label="Farmed">
        {card.farming.days === 0 ? '—' : `${count(card.farming.days, 'day')} in ${count(card.farming.weeks, 'week')}`}
      </Row>
      {costs ? <Row label="Spent">{formatUsd(costs.totalUsd)}</Row> : null}
      {costs?.perPointUsd ? <Row label="Cost per point">${formatAmount(costs.perPointUsd)}</Row> : null}
    </dl>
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
  return (
    <Card title="My farming" description={card.mine ? undefined : 'Check a task or note your points to start.'}>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-3">
          <Headline card={card} now={now} />
          {canEdit && !pointsAreRead(card) ? (
            <PointsForm tenantId={tenantId} projectId={card.id} current={card.points} onSaved={onSaved} />
          ) : null}
        </div>
        <Figures card={card} now={now} />
      </div>
      {points.length > 1 ? (
        <div className="mt-4">
          <p className="mb-1 text-xs text-zinc-500 tabular-nums">
            {hovered === null
              ? 'Points over time'
              : `${formatDate(hovered.ts)} · ${formatAmount(hovered.value)} points`}
          </p>
          <ValueChart points={points} busy={false} onActive={setHovered} format={asPoints} />
        </div>
      ) : null}
    </Card>
  );
}

/** Days of the log shown before "Show all". */
const LOG_SHOWN = 7;

/** The days farmed (A9), newest first: the tasks checked and the points noted on each. */
export function FarmLog({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (card.farmLog.length === 0) return null;
  const shown = open ? card.farmLog : card.farmLog.slice(0, LOG_SHOWN);
  return (
    <Card title="History" description="What you did, day by day.">
      <ul className="divide-y divide-zinc-800 text-sm">
        {shown.map((entry) => (
          <li key={entry.day} className="flex justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block text-zinc-100">{day(entry.day)}</span>
              {entry.tasks.length > 0 ? (
                <span className="block text-xs break-words text-zinc-400">{entry.tasks.join(' · ')}</span>
              ) : null}
            </span>
            {entry.points === null ? null : (
              <span className="shrink-0 text-right text-zinc-200 tabular-nums">
                {formatAmount(entry.points)}
                <span className="block text-xs text-zinc-500">points</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      {card.farmLog.length > LOG_SHOWN ? (
        <button
          type="button"
          onClick={() => {
            setOpen(!open);
          }}
          className="mt-2 text-sm text-emerald-300 hover:underline"
        >
          {open ? 'Show less' : `Show all ${String(card.farmLog.length)} days`}
        </button>
      ) : null}
    </Card>
  );
}
