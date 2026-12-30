'use client';

import type { SwapReferralPersonView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card, Empty, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { feeBps } from '@/lib/deposit-swap.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { personText, sharePercent } from '@/lib/swap-referrals.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { PersonSheet } from './person-sheet.tsx';

const ALL_BPS = 10_000;

function ShareForm({
  shareBps,
  onSaved,
  onCancel,
}: Readonly<{ shareBps: number; onSaved: () => void; onCancel: () => void }>): JSX.Element {
  const [typed, setTyped] = useState(String(shareBps / 100));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const bps = feeBps(typed, ALL_BPS);
  const save = async (chosen: number): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await withReauth(() => api.chooseReferralShare(chosen));
      onSaved();
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };
  return (
    <form
      className="mb-4 space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (bps !== null) void save(bps);
      }}
    >
      <Field
        label="The part of our fee for who invites, in %"
        hint="It holds from the next swaps: those already in the book keep theirs."
        inputMode="decimal"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={bps === null || bps === shareBps}>
          Save
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function PersonRow({ person, onOpen }: Readonly<{ person: SwapReferralPersonView; onOpen: () => void }>): JSX.Element {
  const { name, status, swaps, dueUsd, lastPaidAt } = person;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center justify-between gap-4 rounded-lg px-2 py-3 text-left hover:bg-raised"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{name}</span>
          <span className="block text-xs text-sub">
            {personText(status, swaps)}
            {lastPaidAt === null ? '' : `, last paid ${formatDate(lastPaidAt)}`}
          </span>
        </span>
        {status === 'waiting' ? (
          <span className="shrink-0 text-sm text-warn">To approve</span>
        ) : (
          <span className="shrink-0 text-right text-sm">
            <span className="block font-medium text-ink tabular-nums">{formatUsd(dueUsd)}</span>
            <span className="block text-xs text-sub">to pay</span>
          </span>
        )}
      </button>
    </li>
  );
}

/** For the operator: who to pay, how much and where. The app only keeps the account. */
export function ReferralBook({ onChanged }: Readonly<{ onChanged: () => void }>): JSX.Element {
  const { data, error, reload } = useApiData(api.swapReferralBook, cacheKey('swap-referral-book'));
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const refresh = (): void => {
    void reload();
    onChanged();
  };
  const open = data?.people.find(({ id }) => id === openId);
  return (
    <Card
      title="Who to pay"
      description="Only you see this. Swaps are opened without any fee for now, so everything stays at zero."
      actions={
        data && !editing ? (
          <button
            type="button"
            onClick={() => {
              setEditing(true);
            }}
            className="text-sm text-accent hover:underline"
          >
            Change the {sharePercent(data.shareBps)}
          </button>
        ) : null
      }
    >
      {data && editing ? (
        <ShareForm
          shareBps={data.shareBps}
          onSaved={() => {
            setEditing(false);
            refresh();
          }}
          onCancel={() => {
            setEditing(false);
          }}
        />
      ) : null}
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data?.people.length === 0 ? <Empty>Nobody has a link yet.</Empty> : null}
      <ul className="-mx-2 divide-y divide-line">
        {data?.people.map((person) => (
          <PersonRow
            key={person.id}
            person={person}
            onOpen={() => {
              setOpenId(person.id);
            }}
          />
        ))}
      </ul>
      {open ? (
        <PersonSheet
          person={open}
          onChanged={() => {
            setOpenId(null);
            refresh();
          }}
          onClose={() => {
            setOpenId(null);
          }}
        />
      ) : null}
    </Card>
  );
}
