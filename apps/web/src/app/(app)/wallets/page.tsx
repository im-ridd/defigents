'use client';

import type { DetectWalletResponse, WalletFamily, WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Badge, Button, Card, cn, Field, Page } from '@/components/ui.tsx';
import { ExchangeAccounts } from '@/components/exchange-accounts.tsx';
import { ManualEntries } from '@/components/manual-entries.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatDateTime, shortAddress } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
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

/** Why a pasted name gave no wallet, in words; null when there is nothing to explain. */
function nameMessage(result: DetectWalletResponse, name: string): string | null {
  const service = result.nameService ?? 'This name service';
  switch (result.nameStatus) {
    case 'not-found':
      return `${name} is not registered on ${service}, or it points to no address.`;
    case 'unsupported':
      return `${service} names cannot be looked up yet: paste the address the name points to.`;
    case 'unavailable':
      return `${service} could not be checked right now: try again in a moment, or paste the address.`;
    case 'resolved':
    case null:
      return null;
  }
}

/** What a candidate is, next to its network: a name pointing to an address, or an account name. */
function candidateDetail(c: Candidate): string {
  if (c.name) return `${c.name} points to ${shortAddress(c.address)}`;
  return c.family === 'steem' || c.family === 'hive' ? `account @${c.address}` : '';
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
    const result = await api.detectWallet(tenantId, address);
    const found = result.candidates;
    // A name that did not resolve may still be a Steem/Hive account: then the account is offered.
    const problem = nameMessage(result, address.trim());
    if (problem !== null && found.length === 0) {
      setError(problem);
      return;
    }
    setCandidates(found);
    setFamily(found.length === 1 ? (found[0]?.family ?? null) : null);
    // The name itself is a good default label.
    if (result.nameService !== null || (found.length === 1 && found[0]?.name)) setLabel(address.trim().toLowerCase());
    if (found.length === 0) {
      setError('Not recognized: check that you copied the whole address, or that the Steem/Hive account exists.');
    }
  };

  const add = async (): Promise<void> => {
    const chosen = candidates?.find((c) => c.family === family);
    if (!chosen) return;
    await api.addWallet(tenantId, { family: chosen.family, address: chosen.address, label, tags: parseTags(tags) });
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
      description="Paste a public address, an xpub/zpub (Bitcoin) or kpub (Kaspa), an ENS, SNS or TON name, or a Steem/Hive account name. Never private keys or seed phrases."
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
          placeholder="0x…, bc1…, D…, cosmos1…, thor1…, kaspa:…, name.eth, account name"
          autoComplete="off"
          spellCheck={false}
          required
        />
        {candidates && candidates.length > 1 ? (
          <fieldset className="space-y-2 text-sm">
            <legend className="font-medium text-zinc-200">Which one?</legend>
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
                <span>
                  {familyLabel(c.family, c.address)}
                  <span className="ml-2 text-xs text-zinc-500">{candidateDetail(c)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {candidates?.length === 1 && family ? (
          <div className="space-y-1 text-sm text-zinc-400">
            <p>
              Recognized: <Badge tone="good">{familyLabel(family, candidates[0]?.address)}</Badge>
            </p>
            {candidates[0]?.name ? (
              <p>
                {candidates[0].name} points to{' '}
                <code className="break-all font-mono text-xs text-zinc-300">{candidates[0].address}</code>
              </p>
            ) : null}
          </div>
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
            <Badge>{familyLabel(wallet.family, wallet.address)}</Badge>
            {wallet.tags.map((tag) => (
              <Badge key={tag} tone="good">
                {tag}
              </Badge>
            ))}
          </div>
          {wallet.family === 'manual' || wallet.family === 'cex' ? null : (
            <p className="mt-1 font-mono text-xs text-zinc-400" title={wallet.address}>
              {shortAddress(wallet.address)}
            </p>
          )}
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
  const { data, error, reload } = useApiData(load, cacheKey('wallets', tenantId));
  const canEdit = tenant?.role === 'owner' || tenant?.role === 'admin';
  const loadManual = useCallback(
    () => (tenantId ? api.manualEntries(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const manual = useApiData(loadManual, cacheKey('manual-entries', tenantId));
  const loadExchanges = useCallback(
    () => (tenantId ? api.exchangeAccounts(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const exchanges = useApiData(loadExchanges, cacheKey('exchange-accounts', tenantId));
  const manualReload = manual.reload;
  // An entry changes the manual wallet too (created with the first one, new totals).
  const reloadBoth = useCallback(async () => {
    await Promise.all([manualReload(), reload()]);
  }, [manualReload, reload]);

  return (
    <Page
      title="Manage wallets"
      description="One EVM address covers every EVM network: the app finds the ones where it is active. Addresses stay private to your workspace. To see one wallet on its own, pick it from the selector at the top right."
    >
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
      {tenantId ? (
        <ManualEntries tenantId={tenantId} data={manual.data} canEdit={canEdit} onChanged={reloadBoth} />
      ) : null}
      {tenantId ? (
        <ExchangeAccounts tenantId={tenantId} data={exchanges.data} canEdit={canEdit} onChanged={exchanges.reload} />
      ) : null}
    </Page>
  );
}
