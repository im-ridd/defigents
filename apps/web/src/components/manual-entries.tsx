'use client';

import type { ManualEntriesResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, cn, Field } from '@/components/ui.tsx';
import { WALLET_ROW } from '@/components/wallets/wallet-columns.ts';
import { api } from '@/lib/api.ts';
import { useMoney } from '@/lib/money.tsx';
import { formatAmount, formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';

const today = (): string => new Date().toISOString().slice(0, 10);

/** The form: coin, amount and the day it was acquired (the value over time counts it from then). */
export function AddEntry({
  tenantId,
  coins,
  onAdded,
}: Readonly<{ tenantId: string; coins: ManualEntriesResponse['coins']; onAdded: () => Promise<void> }>): JSX.Element {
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
      className="grid grid-cols-1 gap-3 @lg:grid-cols-[auto_1fr_auto_auto] @lg:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm">
        <span className="font-medium text-ink">Coin</span>
        <select
          value={assetId}
          onChange={(event) => {
            setAssetId(event.target.value);
          }}
          className="mt-1.5 block w-full rounded-lg border border-edge bg-page px-3 py-2 text-ink"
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
        <div className="@lg:col-span-4">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </form>
  );
}

/**
 * Coins that no network we read can show (Monero), entered by hand with the day they were
 * acquired (ADR 0022): the list, with each entry's value today.
 */
export function ManualEntriesList({
  tenantId,
  data,
  canEdit,
  onChanged,
}: Readonly<{
  tenantId: string;
  data: ManualEntriesResponse | undefined;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element | null {
  const money = useMoney();
  const [error, setError] = useState<string | null>(null);
  if (!data || data.entries.length === 0) return null;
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
  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <ul className="divide-y divide-line text-sm">
        {data.entries.map((e) => (
          <li key={e.id} className={cn(WALLET_ROW, 'items-center py-3')}>
            <span className="min-w-0 @xl:col-span-3">
              <span className="font-medium text-ink">
                {formatAmount(e.amount)} {e.symbol}
              </span>
              <span className="block text-xs text-mute">Acquired on {formatDate(e.acquiredAt)}</span>
            </span>
            <span className="text-right tabular-nums text-ink">{money.format(e.valueUsd)}</span>
            {canEdit ? (
              <button
                type="button"
                className="text-right text-xs text-sub hover:text-loss"
                onClick={() => {
                  remove(e.id);
                }}
              >
                Delete
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
