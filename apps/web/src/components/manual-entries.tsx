'use client';

import type { ManualEntriesResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';

const today = (): string => new Date().toISOString().slice(0, 10);

/** The form: coin, amount and the day it was acquired (the value over time counts it from then). */
function AddEntry({
  tenantId,
  coins,
  onAdded,
}: Readonly<{ tenantId: string; coins: ManualEntriesResponse['coins']; onAdded: () => Promise<void> }>) {
  const [assetId, setAssetId] = useState(coins[0]?.assetId ?? '');
  const [amount, setAmount] = useState('');
  const [acquiredAt, setAcquiredAt] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    setBusy(true);
    setError(null);
    api
      .addManualEntry(tenantId, { assetId, amount: amount.trim(), acquiredAt })
      .then(async () => {
        setAmount('');
        await onAdded();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form
      className="grid gap-3 sm:grid-cols-[auto_1fr_auto_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm">
        <span className="font-medium text-zinc-200">Coin</span>
        <select
          value={assetId}
          onChange={(event) => {
            setAssetId(event.target.value);
          }}
          className="mt-1.5 block rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
        >
          {coins.map((c) => (
            <option key={c.assetId} value={c.assetId}>
              {c.name} ({c.symbol})
            </option>
          ))}
        </select>
      </label>
      <Field
        label="Amount"
        inputMode="decimal"
        placeholder="2.5"
        value={amount}
        onChange={(event) => {
          setAmount(event.target.value);
        }}
      />
      <Field
        label="Acquired on"
        type="date"
        max={today()}
        value={acquiredAt}
        onChange={(event) => {
          setAcquiredAt(event.target.value);
        }}
      />
      <Button type="submit" busy={busy} disabled={amount.trim() === '' || assetId === ''}>
        Add
      </Button>
      {error ? (
        <div className="sm:col-span-4">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </form>
  );
}

/**
 * Coins that no network we read can show (Monero), entered by hand with the day they were
 * acquired (ADR 0022). They make a wallet of their own, "Manual entries", in every total.
 */
export function ManualEntries({
  tenantId,
  data,
  canEdit,
  onChanged,
}: Readonly<{
  tenantId: string;
  data: ManualEntriesResponse | undefined;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const remove = (entryId: string): void => {
    if (!window.confirm('Delete this entry? The value over time is recomputed without it.')) return;
    setError(null);
    api
      .removeManualEntry(tenantId, entryId)
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  const coins = data?.coins ?? [];
  return (
    <Card
      title="Entered by hand"
      description={`Coins no network can show, such as Monero (its addresses are private): enter the amount and the day you got it, and the value is followed from then on. Supported: ${coins.map((c) => c.symbol).join(', ')}.`}
    >
      <div className="space-y-4">
        {canEdit && coins.length > 0 ? <AddEntry tenantId={tenantId} coins={coins} onAdded={onChanged} /> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {data && data.entries.length > 0 ? (
          <ul className="divide-y divide-zinc-800 text-sm">
            {data.entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="font-medium text-zinc-100">
                    {formatAmount(e.amount)} {e.symbol}
                  </span>
                  <span className="block text-xs text-zinc-500">Acquired on {formatDate(e.acquiredAt)}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="tabular-nums text-zinc-300">{formatUsd(e.valueUsd)}</span>
                  {canEdit ? (
                    <button
                      type="button"
                      className="text-xs text-zinc-500 hover:text-red-300"
                      onClick={() => {
                        remove(e.id);
                      }}
                    >
                      Delete
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-zinc-500">No entries yet.</p>
        )}
      </div>
    </Card>
  );
}
