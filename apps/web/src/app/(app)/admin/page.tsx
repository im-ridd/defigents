'use client';

import type { OperatorScansResponse, OperatorWallet, ScanChainState } from '@defigents/api-contract';
import type { JSX } from 'react';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { RefreshError, type Refreshable } from '@/components/refresh-error.tsx';
import { Badge, cn, Columns, Empty, Fold, Folds, Page, Section, Stat, WorkArea } from '@/components/ui.tsx';
import { attentionOf, failingChains, type Attention } from '@/lib/admin.ts';
import { api } from '@/lib/api.ts';
import { familyLabel, formatAgo, formatDateTime, plural } from '@/lib/format.ts';
import { useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BackupsPanel } from './backups.tsx';
import { SignerPanel } from './signer.tsx';
import { BackgroundJobs, ExternalServices, Queues } from './system.tsx';

/** The page reads again this often while it is open. */
const POLL_MS = 30_000;

const STATE_LABEL: Readonly<Record<ScanChainState, string>> = {
  complete: 'complete',
  reading: 'reading history',
  failing: 'failing',
  'not-started': 'not started',
  none: 'no history',
};
const STATE_TONE: Readonly<Record<ScanChainState, 'good' | 'warn' | 'bad' | 'neutral'>> = {
  complete: 'good',
  reading: 'warn',
  failing: 'bad',
  'not-started': 'warn',
  none: 'neutral',
};

/** A wallet is still being scanned: its first check, or a history still going back. */
function scanning(wallet: OperatorWallet): boolean {
  return (
    wallet.lastSnapshotAt === null || wallet.chains.some((c) => c.state === 'reading' || c.state === 'not-started')
  );
}

function Summary({ wallets }: Readonly<{ wallets: readonly OperatorWallet[] }>): JSX.Element {
  const workspaces = new Set(wallets.map((w) => w.workspaceId)).size;
  const failing = failingChains(wallets);
  return (
    <div className="mb-6 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
      <Stat compact label="Workspaces" value={String(workspaces)} />
      <Stat compact label="Wallets" value={String(wallets.length)} />
      <Stat
        compact
        label="Still scanning"
        value={String(wallets.filter(scanning).length)}
        hint="First check or history"
      />
      <Stat
        compact
        label="Failing networks"
        value={String(failing)}
        hint={failing === 0 ? 'None' : 'Last history step failed'}
      />
    </div>
  );
}

function WalletScan({ wallet }: Readonly<{ wallet: OperatorWallet }>): JSX.Element {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 font-medium text-ink">
          {wallet.label} <span className="text-xs font-normal text-mute">· {familyLabel(wallet.family)}</span>
          {wallet.managed ? (
            <>
              {' '}
              <Badge tone="neutral">Agents</Badge>
            </>
          ) : null}
        </p>
        <p className="text-xs text-mute">
          {wallet.lastSnapshotAt === null
            ? 'first check pending'
            : `balances ${formatAgo(wallet.lastSnapshotAt)} · networks ${formatAgo(wallet.chainsCheckedAt)}`}
        </p>
      </div>
      {wallet.chains.length === 0 ? (
        <p className="mt-1 text-xs text-mute">No active network found yet.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {wallet.chains.map((c) => (
            <li key={c.chainId} className="text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-ink">{c.name}</span>
                <Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge>
                <span className="text-xs text-mute">
                  {c.transactions} transactions
                  {c.updatedAt ? ` · step ${formatAgo(c.updatedAt)}` : ''}
                  {c.syncedAt ? ` · read whole up to ${formatDateTime(c.syncedAt)}` : ''}
                </span>
              </div>
              {c.error ? <p className="mt-0.5 break-words text-xs text-loss">{c.error}</p> : null}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Two workspaces can share a name: the owner tells them apart. */
function workspaceTitle(wallet: OperatorWallet | undefined): string {
  if (!wallet) return '';
  return wallet.owner === null ? wallet.workspace : `${wallet.workspace} · ${wallet.owner}`;
}

/** How many wallets a workspace has, and what does not go well there. */
function workspaceHint(wallets: readonly OperatorWallet[]): string {
  const failing = failingChains(wallets);
  const waiting = wallets.filter(scanning).length;
  return [
    plural(wallets.length, 'wallet'),
    waiting === 0 ? '' : `${String(waiting)} still scanning`,
    failing === 0 ? '' : `${plural(failing, 'network')} failing`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

function Scans({ scans }: Readonly<{ scans: ApiData<OperatorScansResponse> }>): JSX.Element {
  const { data, error } = scans;
  const byWorkspace = Map.groupBy(data?.wallets ?? [], (w) => w.workspaceId);
  return (
    <Section title="Scans" hint="How the wallets of every workspace are being read.">
      <RefreshError requests={[scans]} className="mb-3" />
      {data === undefined && error === undefined ? <Empty>Loading…</Empty> : null}
      {data ? <Summary wallets={data.wallets} /> : null}
      <Folds>
        {[...byWorkspace].map(([id, wallets]) => (
          <Fold bare key={id} title={workspaceTitle(wallets[0])} hint={workspaceHint(wallets)}>
            <ul className="divide-y divide-line">
              {wallets.map((w) => (
                <WalletScan key={w.id} wallet={w} />
              ))}
            </ul>
          </Fold>
        ))}
      </Folds>
    </Section>
  );
}

/** That nothing needs the operator is said only once everything was read. */
function calmLine(requests: readonly Refreshable[]): string {
  if (requests.some((r) => r.error !== undefined)) return 'Not everything could be read: see below.';
  if (requests.some((r) => r.data === undefined)) return 'Reading how things are…';
  return 'Nothing now: everything works.';
}

/** What needs the operator now. */
function NeedsYou({ items, calm }: Readonly<{ items: readonly Attention[]; calm: string }>): JSX.Element {
  return (
    <WorkArea>
      <Section title="Needs you" count={items.length === 0 ? undefined : items.length}>
        {items.length === 0 ? (
          <p className="text-sm text-sub">{calm}</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {items.map((item) => (
              <li key={item.key} className="py-3">
                <p className={cn('font-medium', item.urgent ? 'text-loss' : 'text-warn')}>{item.what}</p>
                <p className="mt-0.5 text-xs text-sub">{item.why}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </WorkArea>
  );
}

/**
 * The operator page (ADR 0031): what needs the operator, the signer, the background work and how the
 * scans of every workspace are going, for the platform's own account only. Names, networks, times and
 * errors; never addresses.
 */
export default function AdminPage(): JSX.Element {
  return (
    <OperatorOnly>
      <Admin />
    </OperatorOnly>
  );
}

function Admin(): JSX.Element {
  const signer = useApiData(api.operatorSigner);
  const system = useApiData(api.operatorSystem);
  const backups = useApiData(api.operatorBackups);
  const scans = useApiData(api.operatorScans);
  usePoll(signer.reload, POLL_MS, true);
  usePoll(system.reload, POLL_MS, true);
  usePoll(scans.reload, POLL_MS, true);
  const read = { signer: signer.data, system: system.data, backups: backups.data, scans: scans.data };
  return (
    <Page
      width="full"
      title="Admin"
      description="The signer of managed wallets, the background work and the scans of every workspace. Refreshes every 30 seconds."
    >
      <Columns
        side={
          <>
            <BackupsPanel backups={backups} />
            <ExternalServices system={system} />
            <Queues system={system} />
          </>
        }
        last={<Scans scans={scans} />}
      >
        <NeedsYou items={attentionOf(read)} calm={calmLine([signer, system, backups, scans])} />
        <SignerPanel signer={signer} />
        <BackgroundJobs system={system} />
      </Columns>
    </Page>
  );
}
