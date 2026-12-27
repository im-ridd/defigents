'use client';

import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { formatAmount } from '@/lib/format.ts';
import { useAction } from './use-action.ts';

/** A new paper trial that holds many coins: its rules are the ones of its simulation, only the capital is chosen. */
export function StartHeld({
  capital: { min, max },
  available,
  first,
  rules,
  start,
  onStarted,
}: Readonly<{
  capital: { readonly min: number; readonly max: number };
  /** False where there is no worker to run it. */
  available: boolean;
  /** When it opens its first positions. */
  first: string;
  /** What it does with the capital, in a sentence. */
  rules: string;
  start: (body: { capital: string }) => Promise<{ readonly id: string }>;
  onStarted: (id: string) => void;
}>): JSX.Element {
  const [capital, setCapital] = useState('1000');
  const { busy, failure, act } = useAction();
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    act(async () => {
      const trial = await start({ capital: capital.trim() });
      onStarted(trial.id);
    });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field
        label="Capital (USDC)"
        inputMode="decimal"
        autoComplete="off"
        value={capital}
        hint={`From ${formatAmount(String(min))} to ${formatAmount(String(max))}, simulated.`}
        onChange={(event) => {
          setCapital(event.target.value);
        }}
      />
      <p className="rounded-xl bg-zinc-900/60 p-3 text-xs text-zinc-400">
        <span className="font-medium text-zinc-200">{first}</span> {rules} The rules are the ones of the simulation, so
        there is nothing else to choose.
      </p>
      {available ? null : <Alert tone="warning">The worker is not reachable: trials cannot run here.</Alert>}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={!available}>
        Start in paper
      </Button>
    </form>
  );
}
