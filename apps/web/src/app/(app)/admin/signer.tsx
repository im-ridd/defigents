'use client';

import type { OperatorSignerState } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, Button, Card, Field } from '@/components/ui.tsx';
import { MIN_PASSPHRASE, passphraseProblem } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useApiData } from '@/lib/use-api-data.ts';

const STATE: Readonly<Record<OperatorSignerState, { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }>> = {
  uninitialized: { label: 'Not set up', tone: 'neutral' },
  locked: { label: 'Locked', tone: 'warn' },
  unlocked: { label: 'Unlocked', tone: 'good' },
  unavailable: { label: 'Not reachable', tone: 'bad' },
};

type Run = (action: () => Promise<unknown>, after?: () => void) => void;

/** One action at a time, its error under the panel; the passphrase fields empty after it. */
function useRun(reload: () => Promise<void>): { busy: boolean; error: string | null; run: Run } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run: Run = (action, after) => {
    setBusy(true);
    setError(null);
    action()
      .then(async () => {
        after?.();
        await reload();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, error, run };
}

function PassphraseField({
  label,
  value,
  onChange,
  hint,
}: Readonly<{ label: string; value: string; onChange: (value: string) => void; hint?: string }>): JSX.Element {
  return (
    <Field
      label={label}
      type="password"
      autoComplete="off"
      spellCheck={false}
      value={value}
      {...(hint ? { hint } : {})}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

/** First start (ADR 0041): the platform passphrase, typed twice. It is never stored: keep it in a password manager. */
function Initialize({ busy, run }: Readonly<{ busy: boolean; run: Run }>): JSX.Element {
  const [passphrase, setPassphrase] = useState('');
  const [repeated, setRepeated] = useState('');
  const problem = passphraseProblem(passphrase, repeated);
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => withReauth(() => api.initializeSigner(passphrase)),
          () => {
            setPassphrase('');
            setRepeated('');
          },
        );
      }}
    >
      <Alert tone="warning">
        Choose the platform passphrase. It is never stored: save it in your password manager first. Without it, after a
        restart nobody can open the managed wallets again.
      </Alert>
      <PassphraseField
        label="Platform passphrase"
        hint={`At least ${String(MIN_PASSPHRASE)} characters.`}
        value={passphrase}
        onChange={setPassphrase}
      />
      <PassphraseField label="Repeat it" value={repeated} onChange={setRepeated} />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">{passphrase === '' ? '' : (problem ?? 'Ready')}</p>
        <Button type="submit" busy={busy} disabled={problem !== null}>
          Set up and unlock
        </Button>
      </div>
    </form>
  );
}

function Unlock({ busy, run }: Readonly<{ busy: boolean; run: Run }>): JSX.Element {
  const [passphrase, setPassphrase] = useState('');
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => withReauth(() => api.unlockSigner(passphrase)),
          () => {
            setPassphrase('');
          },
        );
      }}
    >
      <p className="text-sm text-zinc-400">
        Locked after a restart or by you: every user&apos;s managed wallets are paused until it is unlocked.
      </p>
      <PassphraseField label="Platform passphrase" value={passphrase} onChange={setPassphrase} />
      <div className="flex justify-end">
        <Button type="submit" busy={busy} disabled={passphrase === ''}>
          Unlock
        </Button>
      </div>
    </form>
  );
}

function ChangePassphrase({ busy, run }: Readonly<{ busy: boolean; run: Run }>): JSX.Element {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeated, setRepeated] = useState('');
  const problem = passphraseProblem(next, repeated);
  return (
    <details className="group rounded-xl border border-zinc-800 p-3">
      <summary className="cursor-pointer text-sm text-zinc-300">Change the passphrase</summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => withReauth(() => api.changeSignerPassphrase({ current, next })),
            () => {
              setCurrent('');
              setNext('');
              setRepeated('');
            },
          );
        }}
      >
        <PassphraseField label="Current passphrase" value={current} onChange={setCurrent} />
        <PassphraseField
          label="New passphrase"
          hint={`At least ${String(MIN_PASSPHRASE)} characters. Every wallet key is sealed again.`}
          value={next}
          onChange={setNext}
        />
        <PassphraseField label="Repeat the new one" value={repeated} onChange={setRepeated} />
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" busy={busy} disabled={current === '' || problem !== null}>
            Change
          </Button>
        </div>
      </form>
    </details>
  );
}

function Unlocked({ busy, run }: Readonly<{ busy: boolean; run: Run }>): JSX.Element {
  const lock = (): void => {
    if (!window.confirm('Lock the signer? Every managed wallet is paused until you unlock it again.')) return;
    run(() => api.lockSigner());
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-400">
          Managed wallets work. Locking stops them all at once, without a passkey.
        </p>
        <Button variant="danger" busy={busy} onClick={lock}>
          Lock
        </Button>
      </div>
      <ChangePassphrase busy={busy} run={run} />
    </div>
  );
}

function Body({ state, busy, run }: Readonly<{ state: OperatorSignerState; busy: boolean; run: Run }>): JSX.Element {
  switch (state) {
    case 'uninitialized':
      return <Initialize busy={busy} run={run} />;
    case 'locked':
      return <Unlock busy={busy} run={run} />;
    case 'unlocked':
      return <Unlocked busy={busy} run={run} />;
    case 'unavailable':
      return <p className="text-sm text-zinc-400">The API cannot reach the signer: check its container.</p>;
  }
}

/** The signer of managed wallets on the operator page (ADR 0041). */
export function SignerPanel(): JSX.Element {
  const { data, error, reload } = useApiData(api.operatorSigner);
  const { busy, error: actionError, run } = useRun(reload);
  const state = data?.state;
  return (
    <Card
      title="Signer"
      description="Keeps the keys of the managed wallets (Agents)."
      actions={state ? <Badge tone={STATE[state].tone}>{STATE[state].label}</Badge> : null}
    >
      {error !== undefined ? <Alert tone="error">{errorMessage(error)}</Alert> : null}
      {state ? <Body state={state} busy={busy} run={run} /> : <p className="text-sm text-zinc-500">Loading…</p>}
      {actionError ? (
        <div className="mt-3">
          <Alert tone="error">{actionError}</Alert>
        </div>
      ) : null}
    </Card>
  );
}
