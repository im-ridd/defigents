import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { ListTable, ListTableRow, type ColumnTitle } from '@/components/list-table.tsx';
import { Alert, Badge, cn, Columns, Section } from '@/components/ui.tsx';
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
import { BackPage } from './back-page.tsx';

function ProgressBar({ share }: Readonly<{ share: number }>): JSX.Element {
  return (
    <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-strong">
      <span className="block h-full rounded-full bg-accent" style={{ width: `${String(share * 100)}%` }} />
    </span>
  );
}

/**
 * What it made, and what kind of figure that is: red and green are only for money made or lost. `short` in a
 * table, where the sign and the colour already say "in profit".
 */
function Result({ trial, short = false }: Readonly<{ trial: Trial; short?: boolean }>): JSX.Element | null {
  const { result } = trial;
  const label = resultLabel(trial);
  if (label === null) return null;
  if (result === null) return <span className="shrink-0 text-right text-xs text-mute">{label}</span>;
  const sign = resultSign(result);
  const colour = sign === null ? 'text-ink' : tone(sign);
  return (
    <span className="block shrink-0 text-right">
      {short && sign !== null ? null : (
        <span className={cn('block text-xs', sign === null ? 'text-sub' : colour)}>{label}</span>
      )}
      <span className={cn('block font-medium tabular-nums', short ? 'text-sm' : 'text-2xl sm:text-3xl', colour)}>
        {result.text}
      </span>
      <span className="block text-xs text-sub tabular-nums">{result.note}</span>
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
        <span className={cn('tabular-nums', trial.needsYou === null ? 'text-sub' : 'font-medium text-warn')}>
          {text}
        </span>
      )}
    </span>
  );
}

/** The trial, what it tries, how far it is and what it made; the middle ones go under the first where there is no room. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_13rem_8rem] @min-[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_14rem_9rem]';
const WIDE = 'hidden @min-[52rem]:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Trial' },
  { label: 'What it tries', align: 'left', className: WIDE },
  { label: 'How far it is', align: 'left' },
  { label: 'Result' },
];

/** One trial in the Lab: what it does, what it made and when it gives an answer. */
function TrialRow({ trial }: Readonly<{ trial: Trial }>): JSX.Element {
  const { name, setup, guide, goals, href } = trial;
  return (
    <ListTableRow columns={COLUMNS} href={href} label={name}>
      <div className="min-w-0">
        <p className="font-medium text-ink">{name}</p>
        <p className="mt-0.5 text-xs text-sub">{setup}</p>
        <p className="mt-1.5 text-xs text-mute @min-[52rem]:hidden">{guide.what}</p>
      </div>
      <p className={cn(WIDE, 'pr-6 text-xs text-sub')}>{guide.what}</p>
      <div className="order-last col-span-2 min-w-0 space-y-2 @xl:order-none @xl:col-span-1 @xl:pr-6">
        {goals.length === 0 ? null : <ProgressBar share={progressShare(goals)} />}
        <Status trial={trial} />
      </div>
      <div className="self-start text-right @xl:self-center">
        <Result trial={trial} short />
      </div>
    </ListTableRow>
  );
}

/** The trials of a group, a row each. */
export function TrialTable({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={HEAD}>
      {trials.map((trial) => (
        <TrialRow key={trial.key} trial={trial} />
      ))}
    </ListTable>
  );
}

/** The trials that are over, a line each: how they were set up and what they made. */
export function FinishedTrials({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  return (
    <ul className="divide-y divide-line">
      {trials.map((trial) => (
        <li key={trial.key}>
          <Link href={trial.href} className="flex items-start justify-between gap-3 py-3 hover:opacity-80">
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="font-medium text-ink">{trial.name}</span>
                <Badge tone={trial.verdict.tone}>{trial.verdict.label}</Badge>
              </span>
              <span className="mt-0.5 block text-xs text-mute">{trial.setup}</span>
            </span>
            <Result trial={trial} short />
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
      <p className="text-xs text-sub tabular-nums">{progressText([goal])}</p>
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
        <div key={label}>
          <dt className="text-xs text-mute">{label}</dt>
          <dd className="mt-0.5 text-ink">{text}</dd>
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
    <Section title="Where it is">
      <Lines lines={lines} />
      {goals.length === 0 ? null : (
        <div className="mt-5 space-y-4">
          {goals.map((goal) => (
            <GoalLine key={goal.label} goal={goal} />
          ))}
        </div>
      )}
    </Section>
  );
}

function HowItWorks({ trial: { guide, question } }: Readonly<{ trial: Trial }>): JSX.Element {
  const lines = [
    { label: 'We want to know', text: question },
    { label: 'What it does', text: guide.how },
    ...(guide.example === null ? [] : [{ label: 'For example', text: guide.example }]),
  ];
  return (
    <Section title="How it works">
      <Lines lines={lines} />
    </Section>
  );
}

/** The page of a trial: what it made, with where it is and how it works beside, then its own details. */
export function TrialPage({
  trial,
  failure,
  figures,
  children,
  details,
}: Readonly<{
  /** Undefined while it loads. */
  trial: Trial | undefined;
  failure: string | null;
  /** Its figures, across the page. */
  figures?: ReactNode;
  /** Its chart, and what it holds. */
  children?: ReactNode;
  /** What most visits do not need, at the bottom. */
  details?: ReactNode;
}>): JSX.Element {
  const last = details ? { last: <div className="space-y-10">{details}</div> } : {};
  return (
    <BackPage href={LAB_HREF} label="Lab">
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      {trial === undefined ? null : (
        <header className="space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-ink">{trial.name}</h1>
              <p className="mt-1 text-sm text-sub">{trial.setup}</p>
            </div>
            <Result trial={trial} />
          </div>
          <p className="max-w-prose text-sm text-sub">{trial.guide.what}</p>
          <Status trial={trial} />
        </header>
      )}
      {trial === undefined && failure === null ? <p className="text-sm text-mute">Loading…</p> : null}
      {figures}
      {trial === undefined ? (
        children
      ) : (
        <Columns
          side={
            <>
              <WhereItIs trial={trial} />
              <HowItWorks trial={trial} />
            </>
          }
          {...last}
        >
          {children}
        </Columns>
      )}
    </BackPage>
  );
}
