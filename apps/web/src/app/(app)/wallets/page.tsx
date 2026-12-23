'use client';

import type { DetectWalletResponse, ManualEntriesResponse, WalletFamily, WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX, type ReactNode, type SubmitEvent } from 'react';
import { Alert, Badge, Button, Card, cn, Field, Page, Toggle } from '@/components/ui.tsx';
import { useAgentsPortfolio } from '@/components/agents/values.tsx';
import { AddExchangeAccount, ExchangeAccountsList } from '@/components/exchange-accounts.tsx';
import { AddEntry, ManualEntriesList } from '@/components/manual-entries.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatDateTime, shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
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

/** The wallet of the workspace a candidate already is (same network family and address), if any. */
function existingWallet(c: Candidate, wallets: readonly WalletSummary[]): WalletSummary | undefined {
  return wallets.find((w) => w.family === c.family && w.address === c.address);
}

/** A wallet by address, key or name: recognised first, then named. Wallets already added are pointed out. */
function AddWallet({
  tenantId,
  wallets,
  onAdded,
}: Readonly<{ tenantId: string; wallets: readonly WalletSummary[]; onAdded: () => Promise<void> }>): JSX.Element {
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

  const chosenCandidate = candidates?.find((c) => c.family === family);
  const already = chosenCandidate ? existingWallet(chosenCandidate, wallets) : undefined;

  const add = async (): Promise<void> => {
    const chosen = chosenCandidate;
    if (!chosen || already) return;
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
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-zinc-400">
        Paste a public address, an xpub/zpub (Bitcoin), Ltub (Litecoin) or kpub (Kaspa), an ENS, SNS or TON name, or a
        Steem/Hive account name. Never private keys or seed phrases.
      </p>
      <Field
        label="Address"
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
          setCandidates(null);
          setFamily(null);
        }}
        placeholder="0x…, bc1…, ltc1…, D…, cosmos1…, cro1…, thor1…, kaspa:…, name.eth, account name"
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
                {existingWallet(c, wallets) ? <span className="ml-2 text-xs text-amber-300">already added</span> : null}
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
      {already ? (
        <Alert tone="warning">
          This wallet is already in your workspace as “{already.label}”: it is read already, no need to add it again.
        </Alert>
      ) : null}
      {candidates && candidates.length > 0 && !already ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
      <Button
        type="submit"
        busy={busy}
        disabled={candidates !== null && (family === null || already !== undefined || label.trim() === '')}
      >
        {candidates === null ? 'Recognize' : 'Add'}
      </Button>
    </form>
  );
}

/** One wallet on one line: name, network, tags, value; editing and deleting behind "Edit". */
function WalletRow({
  wallet,
  valueUsd,
  format,
  tenantId,
  canEdit,
  onChanged,
}: Readonly<{
  wallet: WalletSummary;
  valueUsd: string | undefined;
  /** A dollar value in the currency chosen on the home page. */
  format: (usd: string) => string;
  tenantId: string;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element {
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

  const status =
    wallet.lastSnapshotAt === null
      ? ['first check in progress…']
      : [
          `checked ${formatDateTime(wallet.lastSnapshotAt)}`,
          plural(wallet.activeChains.length, 'network'),
          ...(wallet.historyPending.length > 0 ? ['reading history…'] : []),
        ];
  return (
    <li className="py-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              href={walletHref(wallet.id)}
              className="truncate font-medium text-zinc-100 hover:text-emerald-300 hover:underline"
            >
              {wallet.label}
            </Link>
            {wallet.tags.map((tag) => (
              <Badge key={tag} tone="good">
                {tag}
              </Badge>
            ))}
          </div>
          {/* Wraps on phones instead of cutting the date and the networks off. */}
          <p className="flex flex-wrap gap-x-1.5 text-xs text-zinc-500">
            <span className="font-mono text-zinc-400" title={wallet.address}>
              {shortAddress(wallet.address)}
            </span>
            {status.map((part) => (
              <span key={part}>· {part}</span>
            ))}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="text-sm tabular-nums text-zinc-300">{valueUsd === undefined ? '' : format(valueUsd)}</span>
          {canEdit ? (
            <button
              type="button"
              className="text-xs text-zinc-500 hover:text-zinc-200"
              aria-expanded={editing}
              onClick={() => {
                setEditing((value) => !value);
              }}
            >
              {editing ? 'Close' : 'Edit'}
            </button>
          ) : null}
        </div>
      </div>
      {editing ? (
        <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg bg-zinc-950/40 p-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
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
          <Button variant="danger" busy={busy} onClick={remove}>
            Delete
          </Button>
        </div>
      ) : null}
      {error ? (
        <div className="mt-2">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </li>
  );
}

function plural(count: number, word: string): string {
  return `${String(count)} ${word}${count === 1 ? '' : 's'}`;
}

/** A group of the list, folded by the user; its total next to the title. */
function Group({
  title,
  count,
  total,
  children,
}: Readonly<{ title: string; count: number; total: string | null; children: ReactNode }>): JSX.Element {
  return (
    <details open className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2 text-xs font-medium uppercase tracking-wide text-zinc-500 hover:text-zinc-300">
        <span>
          <span className="mr-1 inline-block transition group-open:rotate-90">›</span>
          {title} · {count}
        </span>
        {total === null ? null : <span className="tabular-nums normal-case">{total}</span>}
      </summary>
      {children}
    </details>
  );
}

type AddKind = 'wallet' | 'exchange' | 'manual';
const ADD_OPTIONS: readonly { value: AddKind; label: string }[] = [
  { value: 'wallet', label: 'Wallet' },
  { value: 'exchange', label: 'Exchange' },
  { value: 'manual', label: 'Manual' },
];

/** Adding anything in one place: a wallet, an exchange account or coins entered by hand. */
function AddCard({
  tenantId,
  wallets,
  coins,
  exchangesEnabled,
  onAdded,
}: Readonly<{
  tenantId: string;
  wallets: readonly WalletSummary[];
  coins: ManualEntriesResponse['coins'];
  exchangesEnabled: boolean;
  onAdded: (kind: AddKind) => Promise<void>;
}>): JSX.Element {
  const [kind, setKind] = useState<AddKind>('wallet');
  return (
    <Card title="Add" actions={<Toggle label="What to add" options={ADD_OPTIONS} value={kind} onChange={setKind} />}>
      {kind === 'wallet' ? <AddWallet tenantId={tenantId} wallets={wallets} onAdded={() => onAdded('wallet')} /> : null}
      {kind === 'exchange' && exchangesEnabled ? (
        <div className="space-y-3">
          <p className="text-sm text-zinc-400">
            Balances and Earn of HTX, Binance, Bybit and OKX through a read-only API key. The key is encrypted for the
            background worker as soon as it arrives and is never shown again.
          </p>
          <AddExchangeAccount tenantId={tenantId} onAdded={() => onAdded('exchange')} />
        </div>
      ) : null}
      {kind === 'exchange' && !exchangesEnabled ? (
        <Alert tone="info">Exchange accounts are not enabled on this server yet.</Alert>
      ) : null}
      {kind === 'manual' ? (
        <div className="space-y-3">
          <p className="text-sm text-zinc-400">
            Coins no network can show, such as Monero (its addresses are private): enter the amount and the day you got
            it, and the value is followed from then on.
          </p>
          <AddEntry tenantId={tenantId} coins={coins} onAdded={() => onAdded('manual')} />
        </div>
      ) : null}
    </Card>
  );
}

/** Wallets of a group whose label, address or tags contain the search. */
function matches(wallet: WalletSummary, search: string): boolean {
  const text = search.trim().toLowerCase();
  if (text === '') return true;
  return [wallet.label, wallet.address, ...wallet.tags, familyLabel(wallet.family, wallet.address)].some((v) =>
    v.toLowerCase().includes(text),
  );
}

const sumUsd = (values: readonly (string | undefined)[]): string | null => {
  const known = values.filter((v): v is string => v !== undefined);
  return known.length === 0 ? null : String(known.reduce((t, v) => t + Number(v), 0));
};

/** The wallets the platform holds the keys of: only listed here, everything about them is in Agents. */
function ManagedCard({
  tenantId,
  wallets,
  values,
  format,
  onChanged,
}: Readonly<{
  tenantId: string;
  wallets: readonly WalletSummary[];
  values: ReadonlyMap<string, string>;
  format: (usd: string) => string;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const total = sumUsd(wallets.map((w) => values.get(w.id)));
  const sum = total === null ? '' : `: ${format(total)}`;
  return (
    <Card
      title="Managed wallets"
      description={`The platform holds their keys and can move their funds. Not in the total above${sum}.`}
      actions={
        <Link href="/agents?tab=wallets" className="text-sm text-emerald-400 hover:underline">
          Open Agents
        </Link>
      }
    >
      <ul className="divide-y divide-zinc-800/60">
        {wallets.map((wallet) => (
          <WalletRow
            key={wallet.id}
            wallet={wallet}
            valueUsd={values.get(wallet.id)}
            format={format}
            tenantId={tenantId}
            canEdit={false}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </Card>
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
  // Values per wallet: the same reading as the home page.
  const loadPortfolio = useCallback(
    () => (tenantId ? api.portfolio(tenantId, { includeHidden: 'false' }) : Promise.resolve(undefined)),
    [tenantId],
  );
  const portfolio = useApiData(loadPortfolio, cacheKey('portfolio', tenantId, undefined, false));
  const agentsPortfolio = useAgentsPortfolio(tenantId);
  const money = useMoney(portfolio.data);
  const formatTotal = (usd: string | null): string | null => (usd === null ? null : money.format(usd));
  const [search, setSearch] = useState('');
  const { reload: manualReload } = manual;
  const { reload: exchangesReload } = exchanges;
  const reloadAll = useCallback(async () => {
    await Promise.all([reload(), manualReload(), exchangesReload()]);
  }, [reload, manualReload, exchangesReload]);

  const values = new Map(
    [...(portfolio.data?.byWallet ?? []), ...(agentsPortfolio.data?.byWallet ?? [])].map((w) => [
      w.walletId,
      w.valueUsd,
    ]),
  );
  const byValue = (a: WalletSummary, b: WalletSummary): number =>
    Number(values.get(b.id) ?? '0') - Number(values.get(a.id) ?? '0');
  const listed = data?.wallets ?? [];
  // The wallets of Agents are listed apart, outside the total (Agents 1b).
  const all = listed.filter((w) => w.managedWalletId === null);
  const ofAgents = listed.filter((w) => w.managedWalletId !== null && matches(w, search)).toSorted(byValue);
  const onChain = all
    .filter((w) => w.family !== 'cex' && w.family !== 'manual' && matches(w, search))
    .toSorted(byValue);
  // One group per network family (EVM, Solana, Steem…), the most valuable first.
  const groups = [...Map.groupBy(onChain, (w) => familyLabel(w.family, w.address))].toSorted(
    ([, a], [, b]) =>
      Number(sumUsd(b.map((w) => values.get(w.id))) ?? '0') - Number(sumUsd(a.map((w) => values.get(w.id))) ?? '0'),
  );
  const manualWallet = all.find((w) => w.family === 'manual');
  const accounts = exchanges.data?.accounts ?? [];
  const many = all.length > 6;

  return (
    <Page
      title="Wallets and exchanges"
      description="Read-only: the app sees what they hold and cannot move it. One EVM address covers every EVM network: the app finds the ones where it is active. Addresses stay private to your workspace. To see one wallet on its own, pick it from the selector at the top right."
    >
      {error ? <Alert tone="error">{errorMessage(error)}</Alert> : null}
      {tenantId && canEdit ? (
        <AddCard
          tenantId={tenantId}
          wallets={listed}
          coins={manual.data?.coins ?? []}
          exchangesEnabled={exchanges.data?.enabled ?? false}
          onAdded={reloadAll}
        />
      ) : null}
      <Card
        title="Followed wallets"
        description={`${plural(all.length, 'wallet')} · total ${money.format(portfolio.data?.totalUsd ?? null)}`}
      >
        {many ? (
          <div className="mb-2">
            <Field
              label="Search"
              placeholder="Name, address, network or tag"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
          </div>
        ) : null}
        {data && all.length === 0 ? <p className="text-sm text-zinc-500">No wallets yet.</p> : null}
        <div className={cn('divide-y divide-zinc-800', data ? '' : 'opacity-60')}>
          {groups.map(([family, wallets]) => (
            <Group
              key={family}
              title={family}
              count={wallets.length}
              total={formatTotal(sumUsd(wallets.map((w) => values.get(w.id))))}
            >
              <ul className="divide-y divide-zinc-800/60">
                {wallets.map((wallet) =>
                  tenantId ? (
                    <WalletRow
                      key={wallet.id}
                      wallet={wallet}
                      valueUsd={values.get(wallet.id)}
                      format={money.format}
                      tenantId={tenantId}
                      canEdit={canEdit}
                      onChanged={reload}
                    />
                  ) : null,
                )}
              </ul>
            </Group>
          ))}
          {tenantId && accounts.length > 0 ? (
            <Group
              title="Exchanges"
              count={accounts.length}
              total={formatTotal(
                sumUsd(accounts.map((a) => (a.walletId === null ? undefined : values.get(a.walletId)))),
              )}
            >
              <ExchangeAccountsList
                tenantId={tenantId}
                accounts={accounts}
                values={values}
                format={money.format}
                canEdit={canEdit}
                onChanged={reloadAll}
              />
            </Group>
          ) : null}
          {tenantId && (manual.data?.entries.length ?? 0) > 0 ? (
            <Group
              title="Manual"
              count={manual.data?.entries.length ?? 0}
              total={formatTotal(manualWallet ? (values.get(manualWallet.id) ?? null) : null)}
            >
              <ManualEntriesList tenantId={tenantId} data={manual.data} canEdit={canEdit} onChanged={reloadAll} />
            </Group>
          ) : null}
        </div>
      </Card>
      {tenantId && ofAgents.length > 0 ? (
        <ManagedCard tenantId={tenantId} wallets={ofAgents} values={values} format={money.format} onChanged={reload} />
      ) : null}
    </Page>
  );
}
