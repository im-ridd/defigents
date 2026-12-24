import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { Alert, Badge, Card, cn } from '@/components/ui.tsx';
import { signedPercent, tone } from '@/lib/pnl.ts';
import { LAB_HREF, progressShare, progressText, type Goal, type Trial } from '@/lib/trials.ts';

function ProgressBar({ share }: Readonly<{ share: number }>): JSX.Element {
  return (
    <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-zinc-800">
      <span className="block h-full rounded-full bg-emerald-400" style={{ width: `${String(share * 100)}%` }} />
    </span>
  );
}

function TrialResult({ trial }: Readonly<{ trial: Trial }>): JSX.Element | null {
  if (trial.result === null) return null;
  return (
    <span className="shrink-0 text-right">
      <span className={cn('block text-lg font-semibold tabular-nums', tone(trial.result))}>
        {trial.figure ?? (signedPercent(trial.result) || '0%')}
      </span>
      <span className="block text-xs text-zinc-500">{trial.resultNote}</span>
    </span>
  );
}

/** One trial in the list of the Lab: what it is, how it goes and how far it is from an answer. */
export function TrialRow({ trial }: Readonly<{ trial: Trial }>): JSX.Element {
  return (
    <li>
      <Link href={trial.href} className="block space-y-3 px-4 py-4 transition hover:bg-zinc-900 sm:px-6">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold text-zinc-100">{trial.name}</span>
              <Badge tone={trial.verdict.tone}>{trial.verdict.label}</Badge>
            </span>
            <span className="mt-0.5 block text-xs text-zinc-500">{trial.setup}</span>
          </span>
          <TrialResult trial={trial} />
        </span>
        {trial.goals.length === 0 || trial.finished ? null : (
          <span className="block space-y-1.5">
            <ProgressBar share={progressShare(trial.goals)} />
            <span className="block text-xs text-zinc-400 tabular-nums">{progressText(trial.goals)} to decide</span>
          </span>
        )}
      </Link>
    </li>
  );
}

/** The trials of one kind, in one card. */
export function TrialList({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  return (
    <ul className="divide-y divide-zinc-800 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
      {trials.map((trial) => (
        <TrialRow key={trial.key} trial={trial} />
      ))}
    </ul>
  );
}

function GoalLine({ goal }: Readonly<{ goal: Goal }>): JSX.Element {
  return (
    <div className="space-y-1.5">
      <ProgressBar share={Math.min(1, goal.done / goal.of)} />
      <p className="text-xs text-zinc-400 tabular-nums">{progressText([goal])}</p>
    </div>
  );
}

/** The answers every trial gives first: what is checked, how it goes, what is missing, what comes of it. */
function WhereItIs({ trial }: Readonly<{ trial: Trial }>): JSX.Element {
  const lines = [
    { label: 'What we are checking', text: trial.question },
    { label: 'So far', text: trial.soFar },
    { label: 'Still missing', text: trial.missing },
    ...(trial.finished ? [] : [{ label: 'And then', text: trial.decision }]),
  ];
  return (
    <Card>
      <dl className="space-y-3 text-sm">
        {lines.map(({ label, text }) => (
          <div key={label} className="sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4">
            <dt className="text-zinc-500">{label}</dt>
            <dd className="mt-0.5 text-zinc-100 sm:mt-0">{text}</dd>
          </div>
        ))}
      </dl>
      {trial.goals.length === 0 || trial.finished ? null : (
        <div className="mt-5 grid gap-4 sm:auto-cols-fr sm:grid-flow-col">
          {trial.goals.map((goal) => (
            <GoalLine key={goal.label} goal={goal} />
          ))}
        </div>
      )}
    </Card>
  );
}

/** The page of a trial: its name and verdict, where it is, then its own details. */
export function TrialPage({
  trial,
  about,
  failure,
  children,
}: Readonly<{
  /** Undefined while it loads. */
  trial: Trial | undefined;
  /** How it works, in a line or two. */
  about: ReactNode;
  failure: string | null;
  children: ReactNode;
}>): JSX.Element {
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href={LAB_HREF} className="inline-flex text-sm text-zinc-400 hover:text-zinc-100">
        ← Lab
      </Link>
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      {trial === undefined ? null : (
        <>
          <header className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold text-zinc-50">
                {trial.name} <Badge tone={trial.verdict.tone}>{trial.verdict.label}</Badge>
              </h1>
              <p className="mt-1 text-sm text-zinc-400">{trial.setup}</p>
            </div>
            <TrialResult trial={trial} />
          </header>
          {about ? <p className="text-sm text-zinc-300">{about}</p> : null}
          <WhereItIs trial={trial} />
        </>
      )}
      {trial === undefined && failure === null ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      {children}
    </div>
  );
}
