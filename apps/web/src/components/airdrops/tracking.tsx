'use client';

import type {
  AirdropAccount,
  AirdropCardResponse,
  AirdropTrackingBody,
  TrackingState,
  WalletSummary,
} from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card, cn, Field } from '@/components/ui.tsx';
import { TRACKING_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDateTime, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';

const STATES = Object.keys(TRACKING_LABELS) as TrackingState[];

/** What the workspace has saved, with the changes given: tasks, state, wallets... */
export function trackingBody(card: AirdropCardResponse, change: Partial<AirdropTrackingBody>): AirdropTrackingBody {
  return {
    state: card.mine?.state ?? 'farming',
    walletIds: card.mine?.walletIds ?? [],
    tasksDone: card.taskList.filter((t) => t.done).map((t) => t.id),
    spentUsd: card.mine?.spentUsd ?? null,
    points: card.mine?.points ?? null,
    notes: card.mine?.notes ?? null,
    ...change,
  };
}

function WalletChips({
  wallets,
  chosen,
  onToggle,
}: Readonly<{ wallets: readonly WalletSummary[]; chosen: ReadonlySet<string>; onToggle: (id: string) => void }>) {
  if (wallets.length === 0) return <p className="text-xs text-zinc-500">No wallets in this workspace.</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {wallets.map((w) => (
        <button
          key={w.id}
          type="button"
          aria-pressed={chosen.has(w.id)}
          onClick={() => {
            onToggle(w.id);
          }}
          className={cn(
            'rounded-full px-2.5 py-1 text-xs font-medium ring-1',
            chosen.has(w.id)
              ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/40'
              : 'text-zinc-400 ring-zinc-700 hover:text-zinc-100',
          )}
        >
          {w.label}
        </button>
      ))}
    </div>
  );
}

/** At most this many accounts on a project. */
const MAX_ACCOUNTS = 10;

/** An account row of the form, with a key of its own while it is edited. */
type AccountRow = AirdropAccount & { key: string };

const rowOf = (account: AirdropAccount): AccountRow => ({ ...account, key: crypto.randomUUID() });

/**
 * The workspace's accounts on the project that are not its wallets (A9): a wallet the protocol made
 * for it, a deposit address, a user id. Public identifiers only.
 */
function AccountsEditor({
  accounts,
  onChange,
}: Readonly<{ accounts: readonly AccountRow[]; onChange: (accounts: AccountRow[]) => void }>): JSX.Element {
  const update = (key: string, change: Partial<AirdropAccount>): void => {
    onChange(accounts.map((account) => (account.key === key ? { ...account, ...change } : account)));
  };
  return (
    <div className="text-sm">
      <p className="font-medium text-zinc-200">Accounts on the project</p>
      <p className="mt-0.5 mb-2 text-xs text-zinc-500">
        A wallet the project made for you, a deposit address or a user id: public addresses only, never a key or a seed.
        On a supported chain, add it as a watch-only wallet too and the app reads its activity.
      </p>
      <ul className="space-y-2">
        {accounts.map((account) => (
          <li key={account.key} className="flex gap-2">
            <input
              aria-label="Account label"
              placeholder="Label"
              maxLength={40}
              value={account.label}
              onChange={(event) => {
                update(account.key, { label: event.target.value });
              }}
              className="w-32 shrink-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none"
            />
            <input
              aria-label="Account address or id"
              placeholder="Address or id"
              maxLength={100}
              value={account.address}
              onChange={(event) => {
                update(account.key, { address: event.target.value });
              }}
              className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="button"
              aria-label="Remove account"
              onClick={() => {
                onChange(accounts.filter((a) => a.key !== account.key));
              }}
              className="shrink-0 px-1.5 text-zinc-500 hover:text-zinc-100"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      {accounts.length < MAX_ACCOUNTS ? (
        <button
          type="button"
          onClick={() => {
            onChange([...accounts, rowOf({ label: '', address: '' })]);
          }}
          className="mt-2 text-sm text-emerald-300 hover:underline"
        >
          Add an account
        </button>
      ) : null}
    </div>
  );
}

/** The accounts as saved: those with neither label nor address are dropped. */
const accountsOf = (accounts: readonly AccountRow[]): AirdropAccount[] =>
  accounts
    .map((a) => ({ label: a.label.trim(), address: a.address.trim() }))
    .filter((a) => a.label !== '' || a.address !== '');

/** What the workspace has saved, for members who cannot change it. */
function ReadOnly({
  card,
  wallets,
}: Readonly<{ card: AirdropCardResponse; wallets: readonly WalletSummary[] }>): JSX.Element {
  const { mine } = card;
  if (!mine) return <p className="text-sm text-zinc-500">This workspace does not track it.</p>;
  const used = wallets.filter((w) => mine.walletIds.includes(w.id)).map((w) => w.label);
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between gap-3">
        <dt className="text-zinc-400">State</dt>
        <dd className="text-zinc-100">{TRACKING_LABELS[mine.state]}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-zinc-400">Wallets</dt>
        <dd className="text-right text-zinc-100">{used.length > 0 ? used.join(', ') : '—'}</dd>
      </div>
      <div className="flex justify-between gap-3">
        <dt className="text-zinc-400">Spent</dt>
        <dd className="text-zinc-100">{formatUsd(mine.spentUsd)}</dd>
      </div>
      {mine.accounts.map((account) => (
        <div key={`${account.label}-${account.address}`} className="flex justify-between gap-3">
          <dt className="text-zinc-400">{account.label}</dt>
          <dd className="min-w-0 font-mono text-xs break-all text-zinc-100">{account.address}</dd>
        </div>
      ))}
      {mine.notes ? <p className="whitespace-pre-wrap text-zinc-300">{mine.notes}</p> : null}
    </dl>
  );
}

function TrackingForm({
  tenantId,
  card,
  wallets,
  onSaved,
}: Readonly<{
  tenantId: string;
  card: AirdropCardResponse;
  wallets: readonly WalletSummary[];
  onSaved: () => Promise<void>;
}>): JSX.Element {
  const [state, setState] = useState<TrackingState>(card.mine?.state ?? 'farming');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(card.mine?.walletIds ?? []));
  const [spent, setSpent] = useState(card.mine?.spentUsd ?? '');
  const [accounts, setAccounts] = useState<AccountRow[]>(() => (card.mine?.accounts ?? []).map(rowOf));
  const [notes, setNotes] = useState(card.mine?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setError(null);
    action()
      .then(() => onSaved())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const save = (): void => {
    const body = trackingBody(card, {
      state,
      walletIds: [...chosen],
      spentUsd: spent.trim() === '' ? null : spent.trim(),
      accounts: accountsOf(accounts),
      notes: notes.trim() === '' ? null : notes.trim(),
    });
    run(() => api.trackAirdrop(tenantId, card.id, body));
  };
  const toggle = (id: string): void => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <label className="block text-sm">
        <span className="font-medium text-zinc-200">State</span>
        <select
          value={state}
          onChange={(event) => {
            setState(event.target.value as TrackingState);
          }}
          className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
        >
          {STATES.map((s) => (
            <option key={s} value={s}>
              {TRACKING_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <div className="text-sm">
        <p className="mb-1.5 font-medium text-zinc-200">Wallets used</p>
        <WalletChips wallets={wallets} chosen={chosen} onToggle={toggle} />
      </div>
      <AccountsEditor accounts={accounts} onChange={setAccounts} />
      <Field
        label="Spent so far (USD)"
        inputMode="decimal"
        placeholder="0"
        hint="Deposits lost, subscriptions… Network and venue fees read by the app are added."
        value={spent}
        onChange={(event) => {
          setSpent(event.target.value);
        }}
      />
      <label className="block text-sm">
        <span className="font-medium text-zinc-200">Notes</span>
        <textarea
          rows={3}
          maxLength={2000}
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
          }}
          className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 focus:border-emerald-400 focus:outline-none"
        />
      </label>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" busy={busy}>
          {card.mine ? 'Save' : 'Start tracking'}
        </Button>
        {card.mine ? (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Stop tracking it? The tasks checked and the notes are removed.')) {
                run(() => api.untrackAirdrop(tenantId, card.id));
              }
            }}
          >
            Stop tracking
          </Button>
        ) : null}
      </div>
      {card.mine ? <p className="text-xs text-zinc-500">Saved {formatDateTime(card.mine.updatedAt)}</p> : null}
    </form>
  );
}

/** What this workspace does about the card: owners and admins change it, other members read it. */
export function TrackingCard({
  tenantId,
  card,
  wallets,
  canEdit,
  onSaved,
}: Readonly<{
  tenantId: string;
  card: AirdropCardResponse;
  wallets: readonly WalletSummary[];
  canEdit: boolean;
  onSaved: () => Promise<void>;
}>): JSX.Element {
  return (
    <Card title="My setup" description="State, wallets and accounts used. Only this workspace sees it.">
      {canEdit ? (
        // Keyed by the save: the form starts again from what was saved.
        <TrackingForm
          key={card.mine?.updatedAt ?? 'new'}
          tenantId={tenantId}
          card={card}
          wallets={wallets}
          onSaved={onSaved}
        />
      ) : (
        <ReadOnly card={card} wallets={wallets} />
      )}
    </Card>
  );
}
