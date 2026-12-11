'use client';

import type { AirdropSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { ProjectLogo } from '@/components/airdrops/logo.tsx';
import { PointsForm } from '@/components/airdrops/my-farming.tsx';
import { Badge } from '@/components/ui.tsx';
import {
  CATEGORY_LABELS,
  COST_LABELS,
  formatDeadlineDay,
  idleDays,
  PRIORITY_LABELS,
  PRIORITY_TONE,
  relativeDay,
  TRACKING_LABELS,
} from '@/lib/airdrops.ts';
import { lastFarmedAt, pointsAreRead, stalePoints, weekChange } from '@/lib/farming.ts';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { agoLabel } from './rows.tsx';

export const projectHref = (id: string): string => `/airdrops/project?id=${id}`;

/** Chains, funds raised and cost, on one line. */
export function ProjectFacts({ project }: Readonly<{ project: AirdropSummary }>): JSX.Element {
  const facts = [
    project.chains.join(', '),
    project.raisedUsd === null ? '' : `Raised ${formatUsd(project.raisedUsd, true)}`,
    project.cost === null ? '' : COST_LABELS[project.cost],
  ].filter((fact) => fact !== '');
  return <p className="truncate text-xs text-zinc-400">{facts.length > 0 ? facts.join(' · ') : 'No details yet'}</p>;
}

/**
 * The badges of a tile, on their own line so the name always shows: draft, our priority, the
 * workspace's tracking, idle or points to note.
 */
function TileBadges({ project, now }: Readonly<{ project: AirdropSummary; now: Date }>): JSX.Element {
  const last = lastFarmedAt(project);
  const idle = idleDays(project.tracking, last, now);
  const stale = stalePoints(project, now);
  return (
    <span className="flex flex-wrap gap-1">
      {project.published ? null : <Badge tone="warn">Draft</Badge>}
      {project.priority ? (
        <Badge tone={PRIORITY_TONE[project.priority]}>{PRIORITY_LABELS[project.priority]}</Badge>
      ) : null}
      {project.tracking ? <Badge tone="good">{TRACKING_LABELS[project.tracking]}</Badge> : null}
      {idle === null ? null : <Badge tone="warn">Idle {idle}d</Badge>}
      {stale === null || idle !== null ? null : <Badge tone="warn">Note points</Badge>}
    </span>
  );
}

/** How far the workspace is on a card it tracks (A9): points, the week's change, tasks, last activity. */
function Progress({ project, now }: Readonly<{ project: AirdropSummary; now: Date }>): JSX.Element {
  const change = weekChange(project, formatAmount);
  const last = lastFarmedAt(project);
  const parts = [
    project.tasks > 0 ? `${String(project.tasksDone)}/${String(project.tasks)} tasks` : null,
    last === null ? 'not farmed yet' : `farmed ${agoLabel(last, now)}`,
  ].filter((part) => part !== null);
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-zinc-400">
      <span className="text-sm font-medium text-zinc-100 tabular-nums">
        {project.points === null ? 'No points yet' : `${formatAmount(project.points)} pts`}
      </span>
      {change === null ? null : <span className="text-emerald-300 tabular-nums">{change} this week</span>}
      <span className="min-w-0 truncate">{parts.join(' · ')}</span>
    </p>
  );
}

function NextDeadline({ project, now }: Readonly<{ project: AirdropSummary; now: Date }>): JSX.Element {
  const deadline = project.nextDeadline;
  return (
    <p className="min-w-0 truncate text-xs text-zinc-300">
      {deadline
        ? `${deadline.what} · ${formatDeadlineDay(deadline.date)} (${relativeDay(deadline.date, now)})`
        : 'No date announced'}
    </p>
  );
}

/** Points noted from the list (A9), for a card the workspace farms whose points are not read (A10). */
function QuickPoints({
  tenantId,
  project,
  onSaved,
}: Readonly<{ tenantId: string; project: AirdropSummary; onSaved: () => Promise<void> }>) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className="shrink-0 rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
      >
        Note points
      </button>
    );
  }
  return (
    <div className="w-full">
      <PointsForm
        tenantId={tenantId}
        projectId={project.id}
        current={project.points}
        compact
        onSaved={async () => {
          setOpen(false);
          await onSaved();
        }}
      />
    </div>
  );
}

/** What the tile lets the workspace do from the list: note its points (owners and admins). */
export interface TileActions {
  readonly tenantId: string;
  readonly onSaved: () => Promise<void>;
}

/**
 * A card of the list: what it is and the next deadline; when tracked, how far the workspace is
 * (A9) and, when it farms it, a field to note its points without opening the card.
 */
export function AirdropTile({
  project,
  now,
  actions,
}: Readonly<{ project: AirdropSummary; now: Date; actions?: TileActions | undefined }>): JSX.Element {
  const tracked = project.tracking !== null && project.tracking !== 'skipped';
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900">
      <Link href={projectHref(project.id)} className="flex min-w-0 flex-col gap-2">
        <div className="flex items-start gap-3">
          <ProjectLogo projectId={project.id} name={project.name} version={project.logoVersion} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-zinc-100">
              {project.name}
              {project.ticker ? (
                <span className="ml-1.5 text-xs font-normal text-zinc-500">${project.ticker}</span>
              ) : null}
            </p>
            <p className="truncate text-xs text-zinc-500">{CATEGORY_LABELS[project.category]}</p>
          </div>
        </div>
        <TileBadges project={project} now={now} />
        {project.tagline ? <p className="line-clamp-2 text-sm text-zinc-300">{project.tagline}</p> : null}
        {tracked ? <Progress project={project} now={now} /> : <ProjectFacts project={project} />}
      </Link>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
        <NextDeadline project={project} now={now} />
        {actions && project.tracking === 'farming' && !pointsAreRead(project) ? (
          <QuickPoints tenantId={actions.tenantId} project={project} onSaved={actions.onSaved} />
        ) : null}
      </div>
    </div>
  );
}
