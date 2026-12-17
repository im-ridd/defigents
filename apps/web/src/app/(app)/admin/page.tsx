'use client';

import type { OperatorWallet, ScanChainState } from '@defigents/api-contract';
import { useEffect, type JSX } from 'react';
import { Alert, Badge, Card, Page, SectionTitle, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatAgo, formatDateTime } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';
import { BacktestsPanel } from './backtests.tsx';
import { BackupsPanel } from './backups.tsx';
import { PaperBotsPanel } from './paper-bots.tsx';
import { SignerPanel } from './signer.tsx';
import { SystemStatus } from './system.tsx';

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
  const failing = wallets.flatMap((w) => w.chains).filter((c) => c.state === 'failing').length;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
      <Stat label="Workspaces" value={String(workspaces)} />
      <Stat label="Wallets" value={String(wallets.length)} />
      <Stat label="Still scanning" value={String(wallets.filter(scanning).length)} hint="First check or history" />
      <Stat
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
        <p className="min-w-0 font-medium text-zinc-100">
          {wallet.label} <span className="text-xs font-normal text-zinc-500">· {familyLabel(wallet.family)}</span>
          {wallet.managed ? (
            <>
              {' '}
              <Badge tone="neutral">Agents</Badge>
            </>
          ) : null}
        </p>
        <p className="text-xs text-zinc-500">
          {wallet.lastSnapshotAt === null
            ? 'first check pending'
            : `balances ${formatAgo(wallet.lastSnapshotAt)} · networks ${formatAgo(wallet.chainsCheckedAt)}`}
        </p>
      </div>
      {wallet.chains.length === 0 ? (
        <p className="mt-1 text-xs text-zinc-500">No active network found yet.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {wallet.chains.map((c) => (
            <li key={c.chainId} className="text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-zinc-200">{c.name}</span>
                <Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge>
                <span className="text-xs text-zinc-500">
                  {c.transactions} transactions
                  {c.updatedAt ? ` · step ${formatAgo(c.updatedAt)}` : ''}
                  {c.syncedAt ? ` · read whole up to ${formatDateTime(c.syncedAt)}` : ''}
                </span>
              </div>
              {c.error ? <p className="mt-0.5 break-words text-xs text-red-300">{c.error}</p> : null}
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

function Scans(): JSX.Element {
  const { data, error, reload } = useApiData(api.operatorScans);
  useEffect(() => {
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reload]);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const byWorkspace = Map.groupBy(data.wallets, (w) => w.workspaceId);
  return (
    <>
      <Summary wallets={data.wallets} />
      {[...byWorkspace].map(([id, wallets]) => (
        <Card key={id} title={workspaceTitle(wallets[0])} description={`${String(wallets.length)} wallets`}>
          <ul className="divide-y divide-zinc-800">
            {wallets.map((w) => (
              <WalletScan key={w.id} wallet={w} />
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}

/**
 * The operator page (ADR 0031): how the scans of every workspace are going, for the platform's own
 * account only. Names, networks, times and errors; never addresses.
 */
export default function AdminPage(): JSX.Element {
  const { me } = useSession();
  if (!me.operator) {
    return (
      <Page title="Not found">
        <Alert tone="error">This page does not exist.</Alert>
      </Page>
    );
  }
  return (
    <Page
      width="wide"
      title="Admin"
      description="The signer of managed wallets, the strategies' backtests and paper bots, the background work, the external services, the database backups and the scans of every workspace. Refreshes every 30 seconds."
    >
      <section className="space-y-6">
        <SectionTitle title="Agents" />
        <SignerPanel />
      </section>
      <section className="space-y-6 pt-2">
        <SectionTitle title="Strategies" />
        <BacktestsPanel />
        <PaperBotsPanel />
      </section>
      <section className="space-y-6 pt-2">
        <SectionTitle title="System" />
        <SystemStatus />
        <BackupsPanel />
      </section>
      <section className="space-y-6 pt-2">
        <SectionTitle title="Scans" />
        <Scans />
      </section>
    </Page>
  );
}
