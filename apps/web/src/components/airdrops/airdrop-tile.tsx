import type { AirdropSummary } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { Badge } from '@/components/ui.tsx';
import {
  CATEGORY_LABELS,
  COST_LABELS,
  formatDeadlineDay,
  idleDays,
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

/** A card of the list: what it is, the next deadline and, when tracked, how far the tasks are. */
export function AirdropTile({ project, now }: Readonly<{ project: AirdropSummary; now: Date }>): JSX.Element {
  const deadline = project.nextDeadline;
  const idle = idleDays(project.tracking, project.lastActivityAt, now);
  return (
    <Link
      href={projectHref(project.id)}
      className="flex min-w-0 flex-col gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate font-medium text-zinc-100">
          {project.name}
          {project.ticker ? <span className="ml-1.5 text-xs font-normal text-zinc-500">${project.ticker}</span> : null}
        </p>
        <span className="flex shrink-0 gap-1">
          <Badge>{CATEGORY_LABELS[project.category]}</Badge>
          {project.tracking ? <Badge tone="good">{TRACKING_LABELS[project.tracking]}</Badge> : null}
          {idle === null ? null : <Badge tone="warn">Idle {idle}d</Badge>}
        </span>
      </div>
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
