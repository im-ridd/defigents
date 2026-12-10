'use client';

import type { AirdropCardResponse, AirdropTrackingBody, TrackingState, WalletSummary } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card, cn, Field } from '@/components/ui.tsx';
import { TRACKING_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDateTime, formatUsd } from '@/lib/format.ts';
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
      <div className="flex justify-between gap-3">
        <dt className="text-zinc-400">Points</dt>
        <dd className="text-zinc-100">{mine.points === null ? '—' : formatAmount(mine.points)}</dd>
      </div>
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
  const [points, setPoints] = useState(card.mine?.points ?? '');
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
      points: points.trim() === '' ? null : points.trim().replaceAll(',', ''),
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
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Spent so far (USD)"
          inputMode="decimal"
          placeholder="0"
          value={spent}
          onChange={(event) => {
            setSpent(event.target.value);
          }}
        />
        <Field
          label="Points"
          inputMode="decimal"
          placeholder="Unknown"
          hint="From the project's dashboard."
          value={points}
          onChange={(event) => {
            setPoints(event.target.value);
          }}
        />
      </div>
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
    <Card title="My tracking" description="Only this workspace sees it.">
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
