'use client';

import type { AirdropCategory, AirdropCost, AirdropStatus, AirdropVenue, TaskRepeat } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import type { CardDraft } from '@/lib/airdrop-draft.ts';
import {
  CATEGORY_LABELS,
  COST_LABELS,
  REPEAT_LABELS,
  STATUS_LABELS,
  STATUS_ORDER,
  VENUE_LABELS,
} from '@/lib/airdrops.ts';

const INPUT =
  'block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none';

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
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

const entries = <T extends string>(labels: Readonly<Record<T, string>>): { value: T; label: string }[] =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));

const CATEGORIES = entries<AirdropCategory>(CATEGORY_LABELS);
const STATUSES = STATUS_ORDER.map((value) => ({ value, label: STATUS_LABELS[value] }));
const COSTS: { value: AirdropCost | ''; label: string }[] = [{ value: '', label: 'Unknown' }, ...entries(COST_LABELS)];
const REPEATS = entries<TaskRepeat>(REPEAT_LABELS);
const VENUES: { value: AirdropVenue | ''; label: string }[] = [{ value: '', label: 'None' }, ...entries(VENUE_LABELS)];

/** Rows of a list (links, deadlines, tasks), each removable, with a button to add one. */
function Rows<T>({
  title,
  rows,
  empty,
  onChange,
  render,
}: Readonly<{
  title: string;
  rows: readonly T[];
  empty: T;
  onChange: (rows: T[]) => void;
  render: (row: T, set: (row: T) => void) => ReactNode;
}>): JSX.Element {
  // Rows have no identity of their own until saved: each gets a key here, kept as rows come and go
  // (only this list adds or removes them).
  const [keys, setKeys] = useState(() => rows.map(() => crypto.randomUUID()));
  return (
    <Card title={title}>
      <ul className="space-y-3">
        {rows.map((row, index) => (
          <li key={keys[index]} className="flex items-start gap-2">
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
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

function Basics({ draft, set }: Readonly<{ draft: CardDraft; set: (change: Partial<CardDraft>) => void }>) {
  const text = (
    key: 'name' | 'ticker' | 'chains' | 'raised' | 'backers' | 'sourceUrl' | 'defillama' | 'coingecko',
  ) => ({
    value: draft[key],
    onChange: (event: { target: { value: string } }) => {
      set({ [key]: event.target.value });
    },
  });
  return (
    <Card title="Card">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" required maxLength={80} {...text('name')} />
        <Field label="Ticker" placeholder="Once announced" maxLength={20} {...text('ticker')} />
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
        <Field label="Chains" placeholder="Solana, Arbitrum" {...text('chains')} />
        <Select
          label="Cost"
          value={draft.cost}
          options={COSTS}
          onChange={(cost: AirdropCost | '') => {
            set({ cost });
          }}
        />
        <Field label="Raised (USD)" placeholder="12.5M" {...text('raised')} />
        <Field label="Backers" placeholder="Fund A, Fund B" {...text('backers')} />
      </div>
      <label className="mt-4 block text-sm">
        <span className="font-medium text-zinc-200">Why it is worth it</span>
        <textarea
          rows={4}
          maxLength={4000}
          value={draft.why}
          onChange={(event) => {
            set({ why: event.target.value });
          }}
          className={`mt-1.5 ${INPUT}`}
        />
      </label>
      <div className="mt-4">
        <Field label="Channel post" type="url" placeholder="https://t.me/…" {...text('sourceUrl')} />
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field
          label="DefiLlama"
          placeholder="Found by name"
          hint="The project page or its id, for TVL, raises and hacks."
          {...text('defillama')}
        />
        <Field
          label="CoinGecko"
          placeholder="From DefiLlama"
          hint="The token's page or id, if DefiLlama does not list it."
          {...text('coingecko')}
        />
      </div>
      <label className="mt-4 block text-sm">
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
      </div>
    </Card>
  );
}

/** The curator's form of a card: facts, deadlines, links and tasks; `children` go after them. */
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
  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      <Basics draft={draft} set={set} />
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
      <Rows
        title="Tasks"
        rows={draft.tasks}
        empty={{ title: '', url: '', repeat: 'once' }}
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
            <select
              aria-label="Repeat"
              value={row.repeat}
              onChange={(event) => {
                setRow({ ...row, repeat: event.target.value as TaskRepeat });
              }}
              className={INPUT}
            >
              {REPEATS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </>
        )}
      />
      <Rows
        title="Links"
        rows={draft.links}
        empty={{ label: '', url: '' }}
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
          </>
        )}
      />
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
