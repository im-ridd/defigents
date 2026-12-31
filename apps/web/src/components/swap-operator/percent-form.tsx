'use client';

import { useState, type JSX } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { feeBps } from '@/lib/deposit-swap.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { useCall } from '@/lib/use-call.ts';

/** A share the operator chooses, typed in percent and saved in hundredths of it, with the passkey. */
export function PercentForm({
  label,
  hint,
  nowBps,
  maxBps,
  choose,
  onSaved,
  onCancel,
}: Readonly<{
  label: string;
  hint: string;
  nowBps: number;
  maxBps: number;
  choose: (bps: number) => Promise<unknown>;
  onSaved: () => void;
  onCancel: () => void;
}>): JSX.Element {
  const [typed, setTyped] = useState(String(nowBps / 100));
  const { busy, error, run } = useCall();
  const bps = feeBps(typed, maxBps);
  return (
    <form
      className="max-w-md space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (bps === null) return;
        run(async () => {
          await withReauth(() => choose(bps));
          onSaved();
        });
      }}
    >
      <Field
        label={label}
        hint={hint}
        inputMode="decimal"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === null ? null : <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={bps === null || bps === nowBps}>
          Save
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
