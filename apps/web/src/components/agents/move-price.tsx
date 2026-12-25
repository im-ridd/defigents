'use client';

import { useState, type JSX } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { isPositive } from '@/lib/decimal-text.ts';
import { errorMessage } from '@/lib/passkeys.ts';

/** Another price for a waiting order, typed in place (Agents 8-4d). */
export function MovePrice({
  price,
  passkey,
  onMove,
  onDone,
}: Readonly<{
  /** Its price now, as the venue has it. */
  price: string;
  /** Moving it asks for the passkey: it opens a position. */
  passkey: boolean;
  onMove: (price: string) => Promise<void>;
  /** Closes the form: moved, or changed one's mind. */
  onDone: () => void;
}>): JSX.Element {
  const [typed, setTyped] = useState(price);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = typed.trim();
  const ready = isPositive(Number(next)) && Number(next) !== Number(price);
  const save = (): void => {
    setBusy(true);
    setError(null);
    onMove(next)
      .then(onDone)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        setBusy(false);
      });
  };
  return (
    <form
      className="space-y-2 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) save();
      }}
    >
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label="New price (USD)"
            inputMode="decimal"
            autoComplete="off"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
        </div>
        <Button variant="ghost" disabled={busy} onClick={onDone}>
          Back
        </Button>
        <Button type="submit" busy={busy} disabled={!ready}>
          Move
        </Button>
      </div>
      {passkey ? <p className="text-xs text-zinc-500">You confirm with your passkey; its exits go with it.</p> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </form>
  );
}
