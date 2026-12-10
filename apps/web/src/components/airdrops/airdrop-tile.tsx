import type { AirdropSummary } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { ProjectLogo } from '@/components/airdrops/logo.tsx';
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
import { formatUsd } from '@/lib/format.ts';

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

/** The badges of a tile: draft, our priority, the workspace's tracking and whether it went idle. */
function TileBadges({ project, idle }: Readonly<{ project: AirdropSummary; idle: number | null }>): JSX.Element {
  return (
    <span className="flex flex-wrap justify-end gap-1">
      {project.published ? null : <Badge tone="warn">Draft</Badge>}
      {project.priority ? (
        <Badge tone={PRIORITY_TONE[project.priority]}>{PRIORITY_LABELS[project.priority]}</Badge>
      ) : null}
      {project.tracking ? <Badge tone="good">{TRACKING_LABELS[project.tracking]}</Badge> : null}
      {idle === null ? null : <Badge tone="warn">Idle {idle}d</Badge>}
    </span>
  );
}

/** A card of the list: what it is, the next deadline and, when tracked, how far the tasks are. */
export function AirdropTile({ project, now }: Readonly<{ project: AirdropSummary; now: Date }>): JSX.Element {
  const deadline = project.nextDeadline;
  const idle = idleDays(project.tracking, project.lastActivityAt, now);
  return (
    <Link
      href={projectHref(project.id)}
      className="flex min-w-0 flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900"
    >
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
        <TileBadges project={project} idle={idle} />
      </div>
      {project.tagline ? <p className="line-clamp-2 text-sm text-zinc-300">{project.tagline}</p> : null}
      <ProjectFacts project={project} />
      <div className="mt-auto flex items-center justify-between gap-2 pt-1 text-xs">
        <span className="min-w-0 truncate text-zinc-300">
          {deadline
            ? `${deadline.what} · ${formatDeadlineDay(deadline.date)} (${relativeDay(deadline.date, now)})`
            : 'No date announced'}
        </span>
        {project.tracking && project.tasks > 0 ? (
          <span className="shrink-0 tabular-nums text-zinc-400">
            {project.tasksDone}/{project.tasks} tasks
          </span>
        ) : null}
      </div>
    </Link>
  );
}
