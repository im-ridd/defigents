'use client';

import type { DetectWalletResponse, WalletFamily, WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Badge, Button, Card, Field, cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatDateTime, shortAddress } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';
import { walletHref } from '@/lib/wallet-scope.ts';

type Candidate = DetectWalletResponse['candidates'][number];

function parseTags(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    ),
  ];
}

function AddWallet({ tenantId, onAdded }: Readonly<{ tenantId: string; onAdded: () => Promise<void> }>): JSX.Element {
  const [address, setAddress] = useState('');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [family, setFamily] = useState<WalletFamily | null>(null);
  const [label, setLabel] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = (): void => {
    setAddress('');
    setCandidates(null);
    setFamily(null);
    setLabel('');
    setTags('');
  };

  const detect = async (): Promise<void> => {
    const { candidates: found, nameService } = await api.detectWallet(tenantId, address);
    if (nameService !== null) {
      setError(`${nameService} names are not supported yet: paste the address the name points to.`);
      return;
    }
    setCandidates(found);
    setFamily(found.length === 1 ? (found[0]?.family ?? null) : null);
    if (found.length === 0) setError('Address not recognized: check that you copied all of it.');
  };

  const add = async (): Promise<void> => {
    if (!family) return;
    await api.addWallet(tenantId, { family, address, label, tags: parseTags(tags) });
    reset();
    await onAdded();
  };

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    (candidates === null ? detect() : add())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Card
      title="Add a wallet"
      description="Paste a public address, an xpub/zpub or a Steem/Hive account name. Never private keys or seed phrases."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field
          label="Address"
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
            setCandidates(null);
            setFamily(null);
          }}
          placeholder="0x…, bc1…, T…, EQ…, account name"
          autoComplete="off"
          spellCheck={false}
          required
        />
        {candidates && candidates.length > 1 ? (
          <fieldset className="space-y-2 text-sm">
            <legend className="font-medium text-zinc-200">Which network?</legend>
            {candidates.map((c) => (
              <label key={c.family} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="family"
                  checked={family === c.family}
                  onChange={() => {
                    setFamily(c.family);
                  }}
                  className="accent-emerald-500"
                />
                {familyLabel(c.family)}
              </label>
            ))}
          </fieldset>
        ) : null}
        {candidates?.length === 1 && family ? (
          <p className="text-sm text-zinc-400">
            Recognized: <Badge tone="good">{familyLabel(family)}</Badge>
          </p>
        ) : null}
        {candidates && candidates.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Name"
              value={label}
              onChange={(event) => {
                setLabel(event.target.value);
              }}
              placeholder="e.g. Main MetaMask"
              maxLength={80}
              required
            />
            <Field
              label="Tags"
              hint="Comma separated, e.g. hot, airdrop"
              value={tags}
              onChange={(event) => {
                setTags(event.target.value);
              }}
            />
          </div>
        ) : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button type="submit" busy={busy} disabled={candidates !== null && (family === null || label.trim() === '')}>
          {candidates === null ? 'Recognize' : 'Add'}
        </Button>
      </form>
    </Card>
  );
}

function WalletRow({
  wallet,
  tenantId,
  onChanged,
}: Readonly<{ wallet: WalletSummary; tenantId: string; onChanged: () => Promise<void> }>): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(wallet.label);
  const [tags, setTags] = useState(wallet.tags.join(', '));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (action: () => Promise<unknown>): void => {
    setError(null);
    setBusy(true);
    action()
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const save = (): void => {
    run(async () => {
      await api.updateWallet(tenantId, wallet.id, { label, tags: parseTags(tags) });
      setEditing(false);
    });
  };

  const remove = (): void => {
    if (!window.confirm(`Delete "${wallet.label}"? Its balance history is deleted too.`)) return;
    run(() => withReauth(() => api.removeWallet(tenantId, wallet.id)));
  };

  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={walletHref(wallet.id)}
              className="font-medium text-zinc-100 hover:text-emerald-300 hover:underline"
            >
              {wallet.label}
            </Link>
            <Badge>{familyLabel(wallet.family)}</Badge>
            {wallet.tags.map((tag) => (
              <Badge key={tag} tone="good">
                {tag}
              </Badge>
            ))}
          </div>
          <p className="mt-1 font-mono text-xs text-zinc-400" title={wallet.address}>
            {shortAddress(wallet.address)}
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {wallet.lastSnapshotAt === null
              ? 'First check in progress…'
              : `Last snapshot ${formatDateTime(wallet.lastSnapshotAt)} · active networks: ${String(wallet.activeChains.length)}`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              setEditing((value) => !value);
            }}
          >
            {editing ? 'Cancel' : 'Edit'}
          </Button>
          <Button variant="danger" busy={busy && !editing} onClick={remove}>
            Delete
          </Button>
        </div>
      </div>
      {editing ? (
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field
            label="Name"
            value={label}
            maxLength={80}
            onChange={(event) => {
              setLabel(event.target.value);
            }}
          />
          <Field
            label="Tags"
            value={tags}
            onChange={(event) => {
              setTags(event.target.value);
            }}
          />
          <Button busy={busy} onClick={save} disabled={label.trim() === ''}>
            Save
          </Button>
        </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </li>
  );
}

export default function WalletsPage(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const load = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const { data, error, reload } = useApiData(load);
  const canEdit = tenant?.role === 'owner' || tenant?.role === 'admin';

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Manage wallets</h1>
      <p className="text-sm text-zinc-400">
        One EVM address covers every EVM network: the app finds the ones where it is active. Addresses stay private to
        your workspace. To see one wallet on its own, pick it from the selector at the top right.
      </p>
      {error ? <Alert tone="error">{errorMessage(error)}</Alert> : null}
      {tenantId && canEdit ? <AddWallet tenantId={tenantId} onAdded={reload} /> : null}
      <Card title="Your wallets">
        {data?.wallets.length === 0 ? <p className="text-sm text-zinc-500">No wallets yet.</p> : null}
        <ul className={cn('divide-y divide-zinc-800', data ? '' : 'opacity-60')}>
          {(data?.wallets ?? []).map((wallet) =>
            tenantId ? <WalletRow key={wallet.id} wallet={wallet} tenantId={tenantId} onChanged={reload} /> : null,
          )}
        </ul>
      </Card>
    </div>
  );
}
