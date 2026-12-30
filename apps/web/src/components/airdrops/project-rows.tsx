'use client';

import type { AirdropSummary } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { ProjectLogo } from '@/components/airdrops/logo.tsx';
import { PointsForm } from '@/components/airdrops/my-farming.tsx';
import { ListTable, ListTableRow, type ColumnTitle } from '@/components/list-table.tsx';
import { Badge, cn } from '@/components/ui.tsx';
import {
  CATEGORY_LABELS,
  COST_LABELS,
  formatDeadlineDay,
  idleDays,
  NEW_TRACKING,
  PRIORITY_LABELS,
  PRIORITY_TONE,
  projectHref,
  relativeDay,
  TRACKING_LABELS,
} from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { lastFarmedAt, pointsAreRead, weekChange } from '@/lib/farming.ts';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { agoLabel } from './rows.tsx';

/** What the list lets the workspace do without opening a card (owners and admins). */
export interface ListActions {
  readonly tenantId: string;
  readonly onSaved: () => Promise<void>;
}

const COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_10rem_10rem_8rem]';

/** A button among a row's figures: above the link that covers the row. */
function RowButton({
  busy = false,
  onClick,
  children,
}: Readonly<{ busy?: boolean; onClick: () => void; children: ReactNode }>): JSX.Element {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="relative z-10 -my-1 py-1 text-xs font-medium text-accent hover:text-ink disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/** What it is: logo, name, our judgement, one line about it; `children` is for where the columns do not fit. */
function Name({ project, children }: Readonly<{ project: AirdropSummary; children: ReactNode }>): JSX.Element {
  // Farming needs no badge: the figures beside say how it goes.
  const state = project.tracking === null || project.tracking === 'farming' ? null : project.tracking;
  return (
    <div className="flex min-w-0 items-start gap-3">
      <ProjectLogo projectId={project.id} name={project.name} version={project.logoVersion} />
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium text-ink">{project.name}</span>
          {project.ticker ? <span className="text-xs text-mute">${project.ticker}</span> : null}
          {project.priority ? (
            <Badge tone={PRIORITY_TONE[project.priority]}>{PRIORITY_LABELS[project.priority]}</Badge>
          ) : null}
          {state === null ? null : <Badge>{TRACKING_LABELS[state]}</Badge>}
          {project.published ? null : <Badge tone="warn">Draft</Badge>}
        </p>
        <p className="mt-0.5 line-clamp-2 text-xs text-mute">
          {[CATEGORY_LABELS[project.category], project.tagline].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-1 text-xs text-sub @xl:hidden">{children}</div>
      </div>
    </div>
  );
}

/** The first deadline to come, over how far it is; `none` is said when there is no date. */
function NextDate({ project, now }: Readonly<{ project: AirdropSummary; now: Date }>): JSX.Element {
  const deadline = project.nextDeadline;
  if (deadline === null) return <p className="hidden text-mute @xl:block">No date</p>;
  return (
    <div className="hidden min-w-0 @xl:block">
      <p className="text-ink">
        {formatDeadlineDay(deadline.date)} <span className="text-xs text-mute">{relativeDay(deadline.date, now)}</span>
      </p>
      <p className="line-clamp-2 text-xs text-mute">{deadline.what}</p>
    </div>
  );
}

/** The same, in one line for a phone; nothing without a date. */
function nextDateText({ nextDeadline }: AirdropSummary, now: Date): string | null {
  if (nextDeadline === null) return null;
  return `${nextDeadline.what}, ${formatDeadlineDay(nextDeadline.date)} (${relativeDay(nextDeadline.date, now)})`;
}

const MINE_HEAD: readonly ColumnTitle[] = [
  { label: 'Project' },
  { label: 'What you did', align: 'left' },
  { label: 'Next date', align: 'left' },
  { label: 'Points' },
];

function Points({ project, children }: Readonly<{ project: AirdropSummary; children: ReactNode }>): JSX.Element {
  const change = weekChange(project, formatAmount);
  return (
    <div className="text-right tabular-nums">
      <p className={project.points === null ? 'text-mute' : 'font-medium text-ink'}>
        {project.points === null ? 'No points' : formatAmount(project.points)}
      </p>
      {change === null ? null : (
        <p className={cn('text-xs', change.startsWith('+') ? 'text-gain' : 'text-sub')}>{change} this week</p>
      )}
      {children}
    </div>
  );
}

function MineRow({
  project,
  now,
  actions,
}: Readonly<{ project: AirdropSummary; now: Date; actions: ListActions | undefined }>): JSX.Element {
  const [noting, setNoting] = useState(false);
  const last = lastFarmedAt(project);
  const farmed = last === null ? 'Not farmed yet' : `Farmed ${agoLabel(last, now)}`;
  const tone = idleDays(project.tracking, last, now) === null ? 'text-mute' : 'text-warn';
  const tasks = project.tasks > 0 ? `${String(project.tasksDone)} of ${String(project.tasks)} tasks` : 'No tasks';
  return (
    <ListTableRow columns={COLUMNS} href={projectHref(project.id)} label={project.name}>
      <Name project={project}>
        <p>
          {tasks} · <span className={tone === 'text-warn' ? tone : undefined}>{farmed}</span>
        </p>
        <p>{nextDateText(project, now)}</p>
      </Name>
      <div className="hidden @xl:block">
        <p className="text-ink">{tasks}</p>
        <p className={cn('text-xs', tone)}>{farmed}</p>
      </div>
      <NextDate project={project} now={now} />
      <Points project={project}>
        {actions && project.tracking === 'farming' && !pointsAreRead(project) ? (
          <RowButton
            onClick={() => {
              setNoting(!noting);
            }}
          >
            {noting ? 'Cancel' : 'Note points'}
          </RowButton>
        ) : null}
      </Points>
      {noting && actions ? (
        <div className="relative z-10 col-span-full max-w-sm">
          <PointsForm
            tenantId={actions.tenantId}
            projectId={project.id}
            current={project.points}
            compact
            onSaved={async () => {
              setNoting(false);
              await actions.onSaved();
            }}
          />
        </div>
      ) : null}
    </ListTableRow>
  );
}

/** The cards the workspace tracks: how far it is on each, and its points, to note from here. */
export function MineRows({
  projects,
  now,
  actions,
}: Readonly<{ projects: readonly AirdropSummary[]; now: Date; actions: ListActions | undefined }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={MINE_HEAD}>
      {projects.map((project) => (
        <MineRow key={project.id} project={project} now={now} actions={actions} />
      ))}
    </ListTable>
  );
}

const OTHERS_HEAD: readonly ColumnTitle[] = [
  { label: 'Project' },
  { label: 'Where', align: 'left' },
  { label: 'Next date', align: 'left' },
  { label: 'Cost' },
];

/** Starts tracking a card as farmed; its wallets and the rest are chosen on its page. */
function Track({ projectId, actions }: Readonly<{ projectId: string; actions: ListActions }>): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const track = (): void => {
    setBusy(true);
    setError(null);
    api
      .trackAirdrop(actions.tenantId, projectId, NEW_TRACKING)
      .then(actions.onSaved)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <>
      <RowButton busy={busy} onClick={track}>
        Track
      </RowButton>
      {error ? <p className="text-xs text-loss">{error}</p> : null}
    </>
  );
}

function OtherRow({
  project,
  now,
  actions,
}: Readonly<{ project: AirdropSummary; now: Date; actions: ListActions | undefined }>): JSX.Element {
  const chains = project.chains.length > 0 ? project.chains.join(', ') : 'Off chain or not known';
  const raised = project.raisedUsd === null ? null : `Raised ${formatUsd(project.raisedUsd, true)}`;
  return (
    <ListTableRow columns={COLUMNS} href={projectHref(project.id)} label={project.name}>
      <Name project={project}>
        <p>{[chains, raised].filter((part) => part !== null).join(' · ')}</p>
        <p>{nextDateText(project, now)}</p>
      </Name>
      <div className="hidden min-w-0 @xl:block">
        <p className="line-clamp-2 text-ink">{chains}</p>
        {raised === null ? null : <p className="text-xs text-mute">{raised}</p>}
      </div>
      <NextDate project={project} now={now} />
      <div className="text-right">
        <p className={project.cost === null ? 'text-mute' : 'text-ink'}>
          {project.cost === null ? 'Not known' : COST_LABELS[project.cost]}
        </p>
        {actions ? <Track projectId={project.id} actions={actions} /> : null}
      </div>
    </ListTableRow>
  );
}

/** Cards it does not farm: opportunities, to track from here, or past ones. */
export function OtherRows({
  projects,
  now,
  actions,
}: Readonly<{ projects: readonly AirdropSummary[]; now: Date; actions?: ListActions | undefined }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={OTHERS_HEAD}>
      {projects.map((project) => (
        <OtherRow key={project.id} project={project} now={now} actions={actions} />
      ))}
    </ListTable>
  );
}
