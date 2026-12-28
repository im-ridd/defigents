import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { Alert, Badge, Card, cn } from '@/components/ui.tsx';
import { tone } from '@/lib/pnl.ts';
import {
  LAB_HREF,
  progressShare,
  progressText,
  resultLabel,
  resultSign,
  statusText,
  type Goal,
  type Trial,
} from '@/lib/trials.ts';

function ProgressBar({ share }: Readonly<{ share: number }>): JSX.Element {
  return (
    <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-zinc-800">
      <span className="block h-full rounded-full bg-emerald-400" style={{ width: `${String(share * 100)}%` }} />
    </span>
  );
}

/** What it made, and first what kind of figure that is: red and green are only for money made or lost. */
function Result({ trial }: Readonly<{ trial: Trial }>): JSX.Element | null {
  const { result } = trial;
  const label = resultLabel(trial);
  if (label === null) return null;
  if (result === null) return <span className="shrink-0 text-right text-xs text-zinc-500">{label}</span>;
  const sign = resultSign(result);
  const colour = sign === null ? 'text-zinc-200' : tone(sign);
  return (
    <span className="shrink-0 text-right">
      <span className={cn('block text-xs font-medium', sign === null ? 'text-zinc-400' : colour)}>{label}</span>
      <span className={cn('block text-lg font-semibold tabular-nums', colour)}>{result.text}</span>
      <span className="block text-xs text-zinc-500 tabular-nums">{result.note}</span>
    </span>
  );
}

/** Its verdict, and what it waits for. */
function Status({ trial }: Readonly<{ trial: Trial }>): JSX.Element {
  const text = statusText(trial);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <Badge tone={trial.verdict.tone}>{trial.verdict.label}</Badge>
      {trial.realFunds ? <Badge tone="bad">Real funds</Badge> : null}
      {text === null ? null : (
        <span className={cn('tabular-nums', trial.needsYou === null ? 'text-zinc-400' : 'font-medium text-amber-300')}>
          {text}
        </span>
      )}
    </span>
  );
}

/** One trial in the Lab: what it does, what it made and when it gives an answer. */
function TrialCard({ trial }: Readonly<{ trial: Trial }>): JSX.Element {
  return (
    <Link
      href={trial.href}
      className="flex h-full flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900 sm:p-5"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block font-semibold text-zinc-100">{trial.name}</span>
          <span className="mt-0.5 block text-xs text-zinc-500">{trial.setup}</span>
        </span>
        <Result trial={trial} />
      </span>
      <span className="text-sm text-zinc-400">{trial.guide.what}</span>
      <span className="mt-auto block space-y-2.5 pt-1">
        {trial.goals.length === 0 ? null : <ProgressBar share={progressShare(trial.goals)} />}
        <Status trial={trial} />
      </span>
    </Link>
  );
}

/** The trials of a section, side by side where there is room. */
export function TrialCards({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {trials.map((trial) => (
        <li key={trial.key} className="min-w-0">
          <TrialCard trial={trial} />
        </li>
      ))}
    </ul>
  );
}

/** The trials that are over, a line each: how they were set up and what they made. */
export function FinishedTrials({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  return (
    <ul className="divide-y divide-zinc-800">
      {trials.map((trial) => (
        <li key={trial.key}>
          <Link href={trial.href} className="flex items-start justify-between gap-3 py-3 hover:opacity-80">
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="font-medium text-zinc-100">{trial.name}</span>
                <Badge tone={trial.verdict.tone}>{trial.verdict.label}</Badge>
              </span>
              <span className="mt-0.5 block text-xs text-zinc-500">{trial.setup}</span>
            </span>
            <Result trial={trial} />
          </Link>
        </li>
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

interface Line {
  readonly label: string;
  readonly text: string;
}

function Lines({ lines }: Readonly<{ lines: readonly Line[] }>): JSX.Element {
  return (
    <dl className="space-y-3 text-sm">
      {lines.map(({ label, text }) => (
        <div key={label} className="sm:grid sm:grid-cols-[9rem_1fr] sm:gap-4">
          <dt className="text-zinc-500">{label}</dt>
          <dd className="mt-0.5 text-zinc-100 sm:mt-0">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How it goes, what is missing and what comes of it. */
function WhereItIs({ trial }: Readonly<{ trial: Trial }>): JSX.Element {
  const { soFar, missing, decision, finished, goals } = trial;
  const lines = [
    { label: 'So far', text: soFar },
    { label: 'Still missing', text: missing },
    ...(finished ? [] : [{ label: 'And then', text: decision }]),
  ];
  return (
    <Card title="Where it is">
      <Lines lines={lines} />
      {goals.length === 0 ? null : (
        <div className="mt-5 grid gap-4 sm:auto-cols-fr sm:grid-flow-col">
          {goals.map((goal) => (
            <GoalLine key={goal.label} goal={goal} />
          ))}
        </div>
      )}
    </Card>
  );
}

function HowItWorks({ trial: { guide, question } }: Readonly<{ trial: Trial }>): JSX.Element {
  const lines = [
    { label: 'We want to know', text: question },
    { label: 'What it does', text: guide.how },
    ...(guide.example === null ? [] : [{ label: 'For example', text: guide.example }]),
  ];
  return (
    <Card title="How it works">
      <Lines lines={lines} />
    </Card>
  );
}

/** The page of a trial: what it made, where it is and how it works, then its own details. */
export function TrialPage({
  trial,
  failure,
  children,
  details,
}: Readonly<{
  /** Undefined while it loads. */
  trial: Trial | undefined;
  failure: string | null;
  /** Its figures and its chart. */
  children?: ReactNode;
  /** What most visits do not need, at the bottom. */
  details?: ReactNode;
}>): JSX.Element {
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href={LAB_HREF} className="inline-flex text-sm text-zinc-400 hover:text-zinc-100">
        ← Lab
      </Link>
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      {trial === undefined ? null : (
        <header className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-zinc-50">{trial.name}</h1>
              <p className="mt-0.5 text-sm text-zinc-500">{trial.setup}</p>
            </div>
            <Result trial={trial} />
          </div>
          <p className="text-sm text-zinc-300">{trial.guide.what}</p>
          <Status trial={trial} />
        </header>
      )}
      {trial === undefined && failure === null ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      {children}
      {trial === undefined ? null : (
        <>
          <WhereItIs trial={trial} />
          <HowItWorks trial={trial} />
        </>
      )}
      {details}
    </div>
  );
}
