'use client';

import type { ManagedWalletView, WalletGoal } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { GoalSelect, SecretReveal } from './parts.tsx';

type SheetProps = Readonly<{ tenantId: string; onClose: () => void; onChanged: () => Promise<void> }>;

/** Bringing in a phrase or a key from another wallet app. It is sealed by the signer and leaves the page. */
export function ImportWallet({ tenantId, open, onClose, onChanged }: SheetProps & { open: boolean }): JSX.Element {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState<WalletGoal>('trading');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = (): void => {
    setSecret('');
    setError(null);
    onClose();
  };
  const submit = (): void => {
    setBusy(true);
    setError(null);
    withReauth(() => api.importManagedWallet(tenantId, { name: name.trim(), goal, secret: secret.trim() }))
      .then(async () => {
        setSecret('');
        setName('');
        onClose();
        await onChanged();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open={open} onClose={close} title="Import a wallet">
      <form
        className="space-y-3"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          label="Name"
          maxLength={60}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <GoalSelect value={goal} onChange={setGoal} />
        <label className="block text-sm">
          <span className="font-medium text-zinc-200">Recovery phrase or private key</span>
          <textarea
            rows={3}
            value={secret}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setSecret(event.target.value);
            }}
            className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 [-webkit-text-security:disc] focus:border-emerald-400 focus:outline-none"
          />
          <span className="mt-1 block text-xs text-zinc-500">
            12 or 24 words, an EVM private key (0x…), or a Solana key as Phantom exports it. A single key gives one
            network only.
          </span>
        </label>
        <Alert tone="warning">
          The platform will hold this key too: the wallet stays usable in the app you import it from, and anything done
          there shows here.
        </Alert>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex justify-end">
          <Button type="submit" busy={busy} disabled={name.trim() === '' || secret.trim() === ''}>
            Import
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** The phrase or key of an active wallet, after a passkey check, blurred until tapped. Gone on close. */
export function ExportWallet({
  tenantId,
  wallet,
  onClose,
  onChanged,
}: SheetProps & { wallet: ManagedWalletView }): JSX.Element {
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reveal = (): void => {
    setBusy(true);
    setError(null);
    withReauth(() => api.exportManagedWallet(tenantId, wallet.id))
      .then((text) => {
        setSecret(text);
        onChanged().catch(() => undefined);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet
      open
      onClose={() => {
        setSecret(null);
        onClose();
      }}
      title={`Export ${wallet.name}`}
    >
      {secret === null ? (
        <div className="space-y-4">
          <p className="text-sm text-zinc-300">
            Opens this wallet in MetaMask, Phantom or any other wallet app. Make sure nobody can see your screen.
          </p>
          <Alert tone="warning">Anyone with these words or this key controls the funds. Never share them.</Alert>
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="flex justify-end">
            <Button busy={busy} onClick={reveal}>
              Show with passkey
            </Button>
          </div>
        </div>
      ) : (
        <SecretReveal walletName={wallet.name} secret={secret} />
      )}
    </Sheet>
  );
}

/** Name and goal; a new goal needs the passkey, since it will decide what the wallet's bots may do. */
export function EditWallet({
  tenantId,
  wallet,
  onClose,
  onChanged,
}: SheetProps & { wallet: ManagedWalletView }): JSX.Element {
  const [name, setName] = useState(wallet.name);
  const [goal, setGoal] = useState<WalletGoal>(wallet.goal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    setBusy(true);
    setError(null);
    const body = { name: name.trim(), goal };
    const save = (): Promise<unknown> => api.updateManagedWallet(tenantId, wallet.id, body);
    (goal === wallet.goal ? save() : withReauth(save))
      .then(async () => {
        onClose();
        await onChanged();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open onClose={onClose} title="Edit wallet">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          label="Name"
          maxLength={60}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <GoalSelect value={goal} onChange={setGoal} />
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex justify-end">
          <Button type="submit" busy={busy} disabled={name.trim() === ''}>
            Save
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/**
 * Deleting an active wallet: its key leaves the platform for good. Funds still in it stay on the
 * chain, reachable only with the phrase or key saved elsewhere, so the name is typed back and the
 * passkey asked.
 */
export function DeleteWallet({
  tenantId,
  wallet,
  onClose,
  onChanged,
}: SheetProps & { wallet: ManagedWalletView }): JSX.Element {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    setBusy(true);
    setError(null);
    withReauth(() => api.removeManagedWallet(tenantId, wallet.id))
      .then(async () => {
        onClose();
        await onChanged();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open onClose={onClose} title={`Delete ${wallet.name}`}>
      <form
        className="space-y-3"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Alert tone="error">
          The platform forgets this wallet&apos;s key for good. Any funds still in it stay on the chain and only your
          {wallet.origin === 'imported' ? ' phrase or key' : ' recovery phrase'} can reach them: move them out or make
          sure you have it saved first.
        </Alert>
        <p className="text-xs text-zinc-500">
          {wallet.lastExportedAt === null
            ? 'Not exported yet: export it first if you are not sure you have the backup.'
            : `Last exported ${formatDate(wallet.lastExportedAt)}.`}
        </p>
        <Field
          label={`Type “${wallet.name}” to confirm`}
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex justify-end">
          <Button type="submit" variant="danger" busy={busy} disabled={typed.trim() !== wallet.name}>
            Delete with passkey
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
