'use client';

import type { SwapFeeResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Field, Toggle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { feeBps } from '@/lib/deposit-swap.ts';
import { formatPercent } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const percentOf = (bps: number): string => String(bps / 100);

function FeeForm({
  fee,
  onSaved,
  onCancel,
}: Readonly<{ fee: SwapFeeResponse; onSaved: () => void; onCancel: () => void }>): JSX.Element {
  const [typed, setTyped] = useState(percentOf(fee.keepBps));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const bps = feeBps(typed, fee.maxBps);
  const save = async (keepBps: number): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await withReauth(() => api.chooseDepositSwapFee(keepBps));
      onSaved();
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (bps !== null) void save(bps);
      }}
    >
      <Field
        label="What we keep of each swap, in %"
        hint={`From 0 to ${percentOf(fee.maxBps)}, the same on every route.`}
        inputMode="decimal"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={bps === null || bps === fee.keepBps}>
          Save
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** For the operator: the quotes with or without what we keep, and how much that is (ADR 0056, section 7). */
export function OurFee({
  withFee,
  onFee,
  onChosen,
}: Readonly<{ withFee: boolean; onFee: (withFee: boolean) => void; onChosen: () => void }>): JSX.Element {
  const { data: fee, error, reload } = useApiData(api.depositSwapFee, cacheKey('deposit-swap-fee'));
  const [editing, setEditing] = useState(false);
  const options = [
    { value: 'none', label: 'No fee' },
    { value: 'ours', label: fee ? `With our ${formatPercent(percentOf(fee.keepBps))}` : 'With our fee' },
  ] as const;
  const close = (): void => {
    setEditing(false);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Toggle
          label="Our fee"
          options={options}
          value={withFee ? 'ours' : 'none'}
          onChange={(chosen) => {
            onFee(chosen === 'ours');
          }}
          className="w-fit"
        />
        {fee && !editing ? (
          <button
            type="button"
            onClick={() => {
              setEditing(true);
            }}
            className="text-sm text-emerald-300 hover:text-emerald-200"
          >
            Change %
          </button>
        ) : null}
      </div>
      {fee && editing ? (
        <FeeForm
          fee={fee}
          onSaved={() => {
            close();
            void reload();
            onChosen();
          }}
          onCancel={close}
        />
      ) : null}
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <p className="text-xs text-zinc-500">Only a comparison for now: swaps are opened without any fee.</p>
    </div>
  );
}
