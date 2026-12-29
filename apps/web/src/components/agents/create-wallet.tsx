'use client';

import type {
  ConfirmManagedWalletBody,
  CreatedManagedWalletResponse,
  ManagedWalletView,
  WalletGoal,
} from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { minutesLeft } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { AddressLine, GoalSelect, PhraseGrid, SecretActions } from './parts.tsx';

/** Types back the words at the given positions; the signer checks them against the stored phrase. */
export function ConfirmWords<T>({
  positions,
  confirm,
  onConfirmed,
}: Readonly<{
  positions: readonly number[];
  confirm: (answers: ConfirmManagedWalletBody['answers']) => Promise<T>;
  onConfirmed: (confirmed: T) => void;
}>): JSX.Element {
  const [words, setWords] = useState<Readonly<Record<number, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = positions.every((p) => (words[p] ?? '').trim() !== '');
  const submit = (): void => {
    setBusy(true);
    setError(null);
    const answers = positions.map((position) => ({ position, word: (words[position] ?? '').trim().toLowerCase() }));
    confirm(answers)
      .then(onConfirmed)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-sm text-zinc-300">Type these words from what you wrote down, to show the phrase is saved.</p>
      <div className="grid grid-cols-2 gap-3">
        {positions.map((position) => (
          <Field
            key={position}
            label={`Word #${String(position)}`}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={words[position] ?? ''}
            onChange={(event) => {
              setWords((now) => ({ ...now, [position]: event.target.value }));
            }}
          />
        ))}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex justify-end">
        <Button type="submit" busy={busy} disabled={!ready}>
          Confirm
        </Button>
      </div>
    </form>
  );
}

type Step =
  | { kind: 'details' }
  | { kind: 'phrase'; created: CreatedManagedWalletResponse }
  | { kind: 'confirm'; created: CreatedManagedWalletResponse }
  | { kind: 'done'; wallet: ManagedWalletView };

function Details({
  tenantId,
  onCreated,
}: Readonly<{ tenantId: string; onCreated: (created: CreatedManagedWalletResponse) => void }>): JSX.Element {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState<WalletGoal>('trading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    setBusy(true);
    setError(null);
    withReauth(() => api.createManagedWallet(tenantId, { name: name.trim(), goal }))
      .then(onCreated)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field
        label="Name"
        placeholder="e.g. Airdrop farming"
        maxLength={60}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <GoalSelect value={goal} onChange={setGoal} />
      <p className="text-xs text-zinc-500">
        One wallet for EVM networks and Solana, from a new 24-word recovery phrase. You confirm with your passkey.
      </p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex justify-end">
        <Button type="submit" busy={busy} disabled={name.trim() === ''}>
          Create
        </Button>
      </div>
    </form>
  );
}

/** A phrase shown this once, until the user says it is written down. */
export function ShowPhrase({
  phrase,
  name,
  backs,
  note,
  onNext,
}: Readonly<{
  phrase: string;
  /** Names the file it can be saved to. */
  name: string;
  /** What it is the only backup of. */
  backs: string;
  note: string;
  onNext: () => void;
}>): JSX.Element {
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-4">
      <Alert tone="warning">
        Write these 24 words on paper, in order, and keep them offline. They are the only backup of {backs} and they are
        shown <strong>only now</strong>. Anyone with them controls the funds.
      </Alert>
      <PhraseGrid phrase={phrase} />
      <SecretActions walletName={name} secret={phrase} />
      <label className="flex items-start gap-2 text-sm text-zinc-300">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => {
            setSaved(event.target.checked);
          }}
          className="mt-0.5 size-4 accent-emerald-500"
        />
        I wrote down all 24 words, in order.
      </label>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">{note}</p>
        <Button disabled={!saved} onClick={onNext}>
          Continue
        </Button>
      </div>
    </div>
  );
}

function Done({ wallet, onClose }: Readonly<{ wallet: ManagedWalletView; onClose: () => void }>): JSX.Element {
  return (
    <div className="space-y-4">
      <Alert tone="success">
        <strong>{wallet.name}</strong> is ready. Its addresses:
      </Alert>
      <div className="space-y-1.5">
        {wallet.evmAddress ? <AddressLine label="EVM" address={wallet.evmAddress} /> : null}
        {wallet.solanaAddress ? <AddressLine label="Solana" address={wallet.solanaAddress} /> : null}
      </div>
      <div className="flex justify-end">
        <Button onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}

const TITLES: Readonly<Record<Step['kind'], string>> = {
  details: 'New wallet',
  phrase: 'Your recovery phrase',
  confirm: 'Confirm two words',
  done: 'Wallet created',
};

/**
 * Creating a managed wallet (ADR 0039): name and goal, the phrase shown once, two words typed back.
 * The phrase lives in this component's state only and goes with it; the addresses appear only once
 * the words are confirmed.
 */
export function CreateWallet({
  tenantId,
  open,
  onClose,
  onChanged,
}: Readonly<{ tenantId: string; open: boolean; onClose: () => void; onChanged: () => Promise<void> }>): JSX.Element {
  const [step, setStep] = useState<Step>({ kind: 'details' });
  // Escape or the back gesture already closed the native dialog: a new one shows it again.
  const [instance, setInstance] = useState(0);
  const close = (): void => {
    const unfinished = step.kind === 'phrase' || step.kind === 'confirm';
    if (
      unfinished &&
      !window.confirm(
        'Leave without confirming? The phrase will not be shown again: the wallet waits for confirmation for 30 minutes, then it is discarded.',
      )
    ) {
      setInstance((n) => n + 1);
      return;
    }
    setStep({ kind: 'details' });
    onClose();
    onChanged().catch(() => undefined);
  };
  return (
    <Sheet key={instance} open={open} onClose={close} title={TITLES[step.kind]}>
      {step.kind === 'details' ? (
        <Details
          tenantId={tenantId}
          onCreated={(created) => {
            setStep({ kind: 'phrase', created });
          }}
        />
      ) : null}
      {step.kind === 'phrase' ? (
        <ShowPhrase
          phrase={step.created.phrase}
          name={step.created.wallet.name}
          backs="this wallet"
          note={`Confirm within ${String(minutesLeft(step.created.expiresAt))} minutes, or the wallet is discarded.`}
          onNext={() => {
            setStep({ kind: 'confirm', created: step.created });
          }}
        />
      ) : null}
      {step.kind === 'confirm' ? (
        <div className="space-y-3">
          <ConfirmWords
            positions={step.created.confirmPositions}
            confirm={(answers) => api.confirmManagedWallet(tenantId, step.created.wallet.id, { answers })}
            onConfirmed={(wallet) => {
              setStep({ kind: 'done', wallet });
            }}
          />
          <button
            type="button"
            className="text-xs text-zinc-500 hover:text-zinc-200"
            onClick={() => {
              setStep({ kind: 'phrase', created: step.created });
            }}
          >
            Back to the phrase
          </button>
        </div>
      ) : null}
      {step.kind === 'done' ? <Done wallet={step.wallet} onClose={close} /> : null}
    </Sheet>
  );
}
