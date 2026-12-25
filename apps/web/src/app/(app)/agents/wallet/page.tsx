'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, type JSX } from 'react';
import { AgentWallet } from '@/components/agents/agent-page.tsx';
import { Alert } from '@/components/ui.tsx';
import { readWalletsOf } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const LOADING = <p className="text-sm text-zinc-500">Loading…</p>;

function Missing({ text }: Readonly<{ text: string }>): JSX.Element {
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <Alert tone="info">{text}</Alert>
      <Link href="/agents?tab=wallets" className="text-sm text-emerald-400 hover:underline">
        ← Back to Agents
      </Link>
    </div>
  );
}

function AgentWalletPage(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const id = useSearchParams().get('id');
  const loadStatus = useCallback(() => (tenantId ? api.agents(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const loadWallets = useCallback(
    () => (tenantId ? api.managedWallets(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const loadRead = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  // The same cache keys as the Agents page: going back and forth reads nothing twice.
  const status = useApiData(loadStatus, cacheKey('agents', tenantId));
  const wallets = useApiData(loadWallets, cacheKey('managed-wallets', tenantId));
  const read = useApiData(loadRead, cacheKey('wallets', tenantId));
  const reloadStatus = status.reload;
  const reloadWallets = wallets.reload;
  const reloadRead = read.reload;
  const reload = useCallback(async () => {
    await Promise.all([reloadStatus(), reloadWallets(), reloadRead()]);
  }, [reloadStatus, reloadWallets, reloadRead]);

  const failure = status.error ?? wallets.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  if (!tenantId || !status.data || !wallets.data) return LOADING;
  const wallet = wallets.data.wallets.find((w) => w.id === id);
  if (!wallet) return <Missing text="This wallet is not among the managed wallets of this workspace." />;
  if (wallet.state === 'pending') {
    return <Missing text="This wallet is waiting for its phrase to be confirmed: confirm two words in Agents first." />;
  }
  return (
    <AgentWallet
      key={wallet.id}
      tenantId={tenantId}
      wallet={wallet}
      wallets={wallets.data.wallets}
      readWallets={readWalletsOf(read.data?.wallets ?? []).get(wallet.id) ?? []}
      status={status.data}
      onChanged={reload}
    />
  );
}

/** One managed wallet of Agents (`/agents/wallet?id=…`): its value, profit, holdings, activity and sends. */
export default function AgentWalletRoute(): JSX.Element {
  return (
    <Suspense fallback={LOADING}>
      <AgentWalletPage />
    </Suspense>
  );
}
