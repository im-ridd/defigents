'use client';

import type {
  AirdropCategory,
  AirdropCost,
  AirdropPointSource,
  AirdropPriority,
  AirdropRequirement,
  AirdropStatus,
  AirdropVenue,
  LinkKind,
  PlanCampaign,
  TaskKind,
  TaskRepeat,
  TradingGoal,
} from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { EMPTY_TASK, type CardDraft, type GoalDraft } from '@/lib/airdrop-draft.ts';
import {
  CAMPAIGN_LABELS,
  CATEGORY_LABELS,
  COST_LABELS,
  LINK_KIND_LABELS,
  POINT_SOURCE_LABELS,
  PRIORITY_LABELS,
  REPEAT_LABELS,
  REQUIREMENT_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  TASK_KIND_LABELS,
  VENUE_LABELS,
} from '@/lib/airdrops.ts';

const INPUT =
  'block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none';

interface Option<T extends string> {
  value: T;
  label: string;
}

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
}>) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value as T);
        }}
        className={`mt-1.5 ${INPUT}`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A select without a label of its own, inside a row. */
function RowSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{ label: string; value: T; options: readonly Option<T>[]; onChange: (value: T) => void }>) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => {
        onChange(event.target.value as T);
      }}
      className={INPUT}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const entries = <T extends string>(labels: Readonly<Record<T, string>>): Option<T>[] =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

const CATEGORIES = entries<AirdropCategory>(CATEGORY_LABELS);
const STATUSES = STATUS_ORDER.map((value) => ({ value, label: STATUS_LABELS[value] }));
const COSTS: Option<AirdropCost | ''>[] = [{ value: '', label: 'Unknown' }, ...entries(COST_LABELS)];
const PRIORITIES: Option<AirdropPriority | ''>[] = [{ value: '', label: 'Not judged' }, ...entries(PRIORITY_LABELS)];
const REPEATS = entries<TaskRepeat>(REPEAT_LABELS);
const TASK_KINDS = entries<TaskKind>(TASK_KIND_LABELS);
const LINK_KINDS = entries<LinkKind>(LINK_KIND_LABELS);
const REQUIREMENTS = entries<AirdropRequirement>(REQUIREMENT_LABELS);
const VENUES: Option<AirdropVenue | ''>[] = [{ value: '', label: 'None' }, ...entries(VENUE_LABELS)];
const PLANS: Option<PlanCampaign | ''>[] = [{ value: '', label: 'No plan' }, ...entries(CAMPAIGN_LABELS)];
const ASKED_BY = entries<TradingGoal['askedBy']>({ campaign: 'The campaign asks for it', us: 'Our own target' });
const POINT_SOURCES: Option<AirdropPointSource | ''>[] = [
  { value: '', label: 'None' },
  ...entries(POINT_SOURCE_LABELS),
];

/** Rows of a list (links, deadlines, tasks, facts), each removable, with a button to add one. */
function Rows<T>({
  title,
  hint,
  rows,
  empty,
  columns = 'sm:grid-cols-[1fr_1fr_auto]',
  onChange,
  render,
}: Readonly<{
  title: string;
  hint?: string;
  rows: readonly T[];
  empty: T;
  /** The grid of a row's fields from the small breakpoint. */
  columns?: string;
  onChange: (rows: T[]) => void;
  render: (row: T, set: (row: T) => void) => ReactNode;
}>): JSX.Element {
  // Rows have no identity of their own until saved: each gets a key here, kept as rows come and go
  // (only this list adds or removes them).
  const [keys, setKeys] = useState(() => rows.map(() => crypto.randomUUID()));
  return (
    <Card title={title}>
      {hint ? <p className="mb-3 text-xs text-zinc-500">{hint}</p> : null}
      <ul className="space-y-3">
        {rows.map((row, index) => (
          <li key={keys[index]} className="flex items-start gap-2">
            <div className={`grid min-w-0 flex-1 gap-2 ${columns}`}>
              {render(row, (next) => {
                onChange(rows.map((r, i) => (i === index ? next : r)));
              })}
            </div>
            <button
              type="button"
              aria-label="Remove"
              className="mt-2 px-1 text-zinc-500 hover:text-red-300"
              onClick={() => {
                setKeys(keys.filter((_, i) => i !== index));
                onChange(rows.filter((_, i) => i !== index));
              }}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>
      <Button
        variant="ghost"
        className="mt-3"
        onClick={() => {
          setKeys([...keys, crypto.randomUUID()]);
          onChange([...rows, empty]);
        }}
      >
        + Add
      </Button>
    </Card>
  );
}

const input = (value: string, onChange: (value: string) => void, placeholder: string, type = 'text') => (
  <input
    type={type}
    value={value}
    placeholder={placeholder}
    aria-label={placeholder}
    onChange={(event) => {
      onChange(event.target.value);
    }}
    className={INPUT}
  />
);

function TextArea({
  label,
  value,
  rows,
  placeholder,
  onChange,
}: Readonly<{ label: string; value: string; rows: number; placeholder?: string; onChange: (value: string) => void }>) {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">{label}</span>
      <textarea
        rows={rows}
        maxLength={4000}
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={`mt-1.5 ${INPUT}`}
      />
    </label>
  );
}

type Section = Readonly<{ draft: CardDraft; set: (change: Partial<CardDraft>) => void }>;
type TextKey =
  | 'name'
  | 'ticker'
  | 'tagline'
  | 'chains'
  | 'raised'
  | 'backers'
  | 'sourceUrl'
  | 'defillama'
  | 'coingecko'
  | 'capital'
  | 'timeNeeded'
  | 'reviewedAt';

/** The props of a text field bound to the draft. */
const bind = ({ draft, set }: Section, key: TextKey) => ({
  value: draft[key],
  onChange: (event: { target: { value: string } }) => {
    set({ [key]: event.target.value });
  },
});

function Basics(section: Section): JSX.Element {
  const { draft, set } = section;
  return (
    <Card title="Card">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required maxLength={80} {...bind(section, 'name')} />
        <Field label="Ticker" placeholder="Once announced" maxLength={20} {...bind(section, 'ticker')} />
        <Select
          label="Status"
          value={draft.status}
          options={STATUSES}
          onChange={(status: AirdropStatus) => {
            set({ status });
          }}
        />
        <Select
          label="Category"
          value={draft.category}
          options={CATEGORIES}
          onChange={(category: AirdropCategory) => {
            set({ category });
          }}
        />
      </div>
      <div className="mt-4">
        <Field label="In one line" placeholder="What the project is" maxLength={140} {...bind(section, 'tagline')} />
      </div>
      <div className="mt-4">
        <Field label="Chains" placeholder="Solana, Arbitrum (none if off chain)" {...bind(section, 'chains')} />
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm text-zinc-200">
        <input
          type="checkbox"
          checked={draft.published}
          onChange={(event) => {
            set({ published: event.target.checked });
          }}
        />
        Published: every workspace sees it (a draft is seen only by you)
      </label>
    </Card>
  );
}

function Judgement(section: Section): JSX.Element {
  const { draft, set } = section;
  return (
    <Card title="Our take">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Priority"
          value={draft.priority}
          options={PRIORITIES}
          onChange={(priority: AirdropPriority | '') => {
            set({ priority });
          }}
        />
        <Field label="Last reviewed" type="date" {...bind(section, 'reviewedAt')} />
      </div>
      <div className="mt-4 space-y-4">
        <TextArea
          label="Why it is worth it"
          rows={5}
          value={draft.why}
          onChange={(why) => {
            set({ why });
          }}
        />
        <TextArea
          label="Risks"
          rows={3}
          placeholder="One per line"
          value={draft.risks}
          onChange={(risks) => {
            set({ risks });
          }}
        />
      </div>
    </Card>
  );
}

function Requirements({ draft, set }: Section): JSX.Element {
  const toggle = (value: AirdropRequirement, on: boolean): void => {
    const next = on ? [...draft.requirements, value] : draft.requirements.filter((r) => r !== value);
    set({ requirements: REQUIREMENTS.map((r) => r.value).filter((r) => next.includes(r)) });
  };
  return (
    <fieldset className="text-sm">
      <legend className="font-medium text-zinc-200">What it asks for</legend>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {REQUIREMENTS.map((r) => (
          <label key={r.value} className="flex items-center gap-1.5 text-zinc-300">
            <input
              type="checkbox"
              checked={draft.requirements.includes(r.value)}
              onChange={(event) => {
                toggle(r.value, event.target.checked);
              }}
            />
            {r.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Farming(section: Section): JSX.Element {
  const { draft, set } = section;
  return (
    <Card title="How to farm it">
      <Requirements {...section} />
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Field label="Capital" placeholder="$100-500 deposit" maxLength={80} {...bind(section, 'capital')} />
        <Field label="Time" placeholder="10 minutes a day" maxLength={80} {...bind(section, 'timeNeeded')} />
        <Select
          label="Cost"
          value={draft.cost}
          options={COSTS}
          onChange={(cost: AirdropCost | '') => {
            set({ cost });
          }}
        />
      </div>
      <Referral {...section} />
    </Card>
  );
}

/** Our referral (A9): the page offers it as the way to join, marked as ours. */
function Referral({ draft, set }: Section): JSX.Element {
  const change = (field: keyof CardDraft['referral']) => ({
    value: draft.referral[field],
    onChange: (event: { target: { value: string } }) => {
      set({ referral: { ...draft.referral, [field]: event.target.value } });
    },
  });
  return (
    <div className="mt-4 grid gap-4 sm:grid-cols-3">
      <Field label="Our referral link" type="url" placeholder="https://…" {...change('url')} />
      <Field label="Referral code" placeholder="If it has one" maxLength={60} {...change('code')} />
      <Field label="What it gives" placeholder="+5% points" maxLength={120} {...change('benefit')} />
    </div>
  );
}

function ProjectSources(section: Section): JSX.Element {
  return (
    <Card title="Project">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Raised (USD)" placeholder="12.5M" {...bind(section, 'raised')} />
        <Field label="Backers" placeholder="Fund A, Fund B" {...bind(section, 'backers')} />
      </div>
      <div className="mt-4">
        <Field label="Channel post" type="url" placeholder="https://t.me/…" {...bind(section, 'sourceUrl')} />
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field
          label="DefiLlama"
          placeholder="Found by name"
          hint="The project page or its id, for TVL, raises and hacks."
          {...bind(section, 'defillama')}
        />
        <Field
          label="CoinGecko"
          placeholder="From DefiLlama"
          hint="The token's page or id, if DefiLlama does not list it."
          {...bind(section, 'coingecko')}
        />
      </div>
    </Card>
  );
}

/** What the app reads by itself: on chain, on a venue or a points program with a public API. */
function AutomaticReading({ draft, set }: Section): JSX.Element {
  return (
    <Card title="Read automatically (optional)">
      <label className="block text-sm">
        <span className="font-medium text-zinc-200">Contracts and programs</span>
        <textarea
          rows={3}
          value={draft.contracts}
          placeholder="0x… or a Solana program, one per line"
          onChange={(event) => {
            set({ contracts: event.target.value });
          }}
          className={`mt-1.5 font-mono text-xs ${INPUT}`}
        />
        <span className="mt-1 block text-xs text-zinc-500">
          The project's contracts (EVM) or programs (Solana), or their explorer pages: each workspace sees when its
          wallets used them and the fees paid.
        </span>
      </label>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Select
          label="Trading venue"
          value={draft.venue}
          options={VENUES}
          onChange={(venue: AirdropVenue | '') => {
            set({ venue });
          }}
        />
        <p className="text-xs text-zinc-500 sm:pt-7">
          Each workspace sees the volume, fees and PnL of its wallets there, read by their addresses.
        </p>
        <Select
          label="Points read from"
          value={draft.pointsSource}
          options={POINT_SOURCES}
          onChange={(pointsSource: AirdropPointSource | '') => {
            set({ pointsSource });
          }}
        />
        <p className="text-xs text-zinc-500 sm:pt-7">
          Each workspace's points are read from the program by its wallets' addresses, every 6 hours: no need to note
          them.
        </p>
      </div>
    </Card>
  );
}

function KeyFacts({ draft, set }: Section): JSX.Element {
  return (
    <Rows
      title="Key facts"
      hint="Tokenomics, points conversion, season, with the source and the day it was true."
      rows={draft.keyFacts}
      empty={{ label: '', value: '', sourceUrl: '', asOf: '' }}
      columns="sm:grid-cols-2"
      onChange={(keyFacts) => {
        set({ keyFacts });
      }}
      render={(row, setRow) => (
        <>
          {input(
            row.label,
            (label) => {
              setRow({ ...row, label });
            },
            'Airdrop share, TGE…',
          )}
          {input(
            row.value,
            (value) => {
              setRow({ ...row, value });
            },
            '30% of supply',
          )}
          {input(
            row.sourceUrl,
            (sourceUrl) => {
              setRow({ ...row, sourceUrl });
            },
            'Source (optional)',
            'url',
          )}
          {input(
            row.asOf,
            (asOf) => {
              setRow({ ...row, asOf });
            },
            'Day',
            'date',
          )}
        </>
      )}
    />
  );
}

function Deadlines({ draft, set }: Section): JSX.Element {
  return (
    <Rows
      title="Deadlines"
      rows={draft.deadlines}
      empty={{ what: '', date: '' }}
      onChange={(deadlines) => {
        set({ deadlines });
      }}
      render={(row, setRow) => (
        <>
          {input(
            row.what,
            (what) => {
              setRow({ ...row, what });
            },
            'Snapshot, season end…',
          )}
          {input(
            row.date,
            (date) => {
              setRow({ ...row, date });
            },
            'Day',
            'date',
          )}
        </>
      )}
    />
  );
}

/** The volume of a trading task (Agents 6-2), under its row: left empty, the task is only to check. */
function GoalFields({ goal, set }: Readonly<{ goal: GoalDraft; set: (goal: GoalDraft) => void }>): JSX.Element {
  const typed = (field: 'volume' | 'everyDays' | 'until' | 'noPlan') => ({
    value: goal[field],
    onChange: (event: { target: { value: string } }) => {
      set({ ...goal, [field]: event.target.value });
    },
  });
  return (
    <div className="grid gap-2 rounded-lg bg-zinc-950/40 p-2 sm:col-span-full sm:grid-cols-3">
      <Field label="Volume (USD)" placeholder="None" inputMode="decimal" {...typed('volume')} />
      <Field label="Every (days)" inputMode="numeric" {...typed('everyDays')} />
      <Field label="Last day" type="date" {...typed('until')} />
      <Select
        label="Who asks for it"
        value={goal.askedBy}
        options={ASKED_BY}
        onChange={(askedBy) => {
          set({ ...goal, askedBy });
        }}
      />
      <Select
        label="Points plan"
        value={goal.campaign}
        options={PLANS}
        onChange={(campaign) => {
          set({ ...goal, campaign });
        }}
      />
      {goal.campaign === '' ? (
        <Field label="Why there is no plan" placeholder="its terms ban bots." maxLength={200} {...typed('noPlan')} />
      ) : null}
    </div>
  );
}

function Tasks({ draft, set }: Section): JSX.Element {
  return (
    <Rows
      title="Tasks"
      rows={draft.tasks}
      empty={EMPTY_TASK}
      columns="sm:grid-cols-[2fr_2fr_1fr_1fr]"
      onChange={(tasks) => {
        set({ tasks });
      }}
      render={(row, setRow) => (
        <>
          {input(
            row.title,
            (title) => {
              setRow({ ...row, title });
            },
            'What to do',
          )}
          {input(
            row.url,
            (url) => {
              setRow({ ...row, url });
            },
            'Link (optional)',
            'url',
          )}
          <RowSelect
            label="Repeat"
            value={row.repeat}
            options={REPEATS}
            onChange={(repeat) => {
              setRow({ ...row, repeat });
            }}
          />
          <RowSelect
            label="How"
            value={row.kind}
            options={TASK_KINDS}
            onChange={(kind) => {
              setRow({ ...row, kind });
            }}
          />
          {row.kind === 'trading' ? (
            <GoalFields
              goal={row.trading}
              set={(trading) => {
                setRow({ ...row, trading });
              }}
            />
          ) : null}
        </>
      )}
    />
  );
}

const EMPTY_LINK: CardDraft['links'][number] = { label: '', url: '', kind: 'website' };

function Links({ draft, set }: Section): JSX.Element {
  return (
    <Rows
      title="Links"
      hint="The project's own pages, and the sources the card was written from."
      rows={draft.links}
      empty={EMPTY_LINK}
      columns="sm:grid-cols-[1fr_2fr_1fr]"
      onChange={(links) => {
        set({ links });
      }}
      render={(row, setRow) => (
        <>
          {input(
            row.label,
            (label) => {
              setRow({ ...row, label });
            },
            'App, Docs, X…',
          )}
          {input(
            row.url,
            (url) => {
              setRow({ ...row, url });
            },
            'https://…',
            'url',
          )}
          <RowSelect
            label="Kind"
            value={row.kind}
            options={LINK_KINDS}
            onChange={(kind) => {
              setRow({ ...row, kind });
            }}
          />
        </>
      )}
    />
  );
}

/** The curator's form of a card (A8 layout): the same sections for every kind of airdrop. */
export function CardForm({
  initial,
  busy,
  error,
  onSubmit,
  footer,
  submitLabel = 'Save card',
  children,
}: Readonly<{
  initial: CardDraft;
  busy: boolean;
  error: string | null;
  onSubmit: (draft: CardDraft) => void;
  footer?: ReactNode;
  submitLabel?: string;
  children?: ReactNode;
}>): JSX.Element {
  const [draft, setDraft] = useState(initial);
  const set = (change: Partial<CardDraft>): void => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const section = { draft, set };
  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      <Basics {...section} />
      <Judgement {...section} />
      <Farming {...section} />
      <Tasks {...section} />
      <KeyFacts {...section} />
      <Deadlines {...section} />
      <Links {...section} />
      <ProjectSources {...section} />
      <AutomaticReading {...section} />
      {children}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="submit" busy={busy}>
          {submitLabel}
        </Button>
        {footer}
      </div>
    </form>
  );
}
