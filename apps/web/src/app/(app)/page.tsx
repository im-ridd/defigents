'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { AgentsTile } from '@/components/agents/values.tsx';
import { AlertsBanner } from '@/components/airdrops/alerts.tsx';
import { PortfolioView } from '@/components/portfolio-view.tsx';
import { Alert, Badge, Button, Card } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatDateTime } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

function EmptyState(): JSX.Element {
  return (
    <Card title="No wallets yet" description="Add an address to see balances and net worth across every network.">
      <Link href="/wallets" className="text-sm text-emerald-400 hover:underline">
        Add a wallet →
      </Link>
    </Card>
  );
}

/** The selected wallet: name, network family, full address with copy, freshness. */
function WalletCard({ wallet }: Readonly<{ wallet: WalletSummary }>): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard.writeText(wallet.address).then(
      () => {
        setCopied(true);
      },
      () => {
        setCopied(false);
      },
    );
  };
  return (
    <Card
      title={wallet.label}
      actions={
        <Link href="/" className="text-sm text-zinc-400 hover:text-zinc-100">
          All wallets
        </Link>
      }
    >
      <div className="flex flex-wrap gap-2">
        <Badge>{familyLabel(wallet.family, wallet.address)}</Badge>
        {wallet.managedWalletId === null ? null : (
          <Link href="/agents?tab=wallets">
            <Badge>Agents · not in the total</Badge>
          </Link>
        )}
        {wallet.tags.map((tag) => (
          <Badge key={tag} tone="good">
            {tag}
          </Badge>
        ))}
      </div>
      <div className="mt-3 flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all font-mono text-xs text-zinc-400">{wallet.address}</code>
        <Button variant="ghost" className="shrink-0 px-2 py-0.5 text-xs" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        {wallet.lastSnapshotAt === null
          ? 'First check in progress…'
          : `Checked ${formatDateTime(wallet.lastSnapshotAt)} · ${String(wallet.activeChains.length)} active networks`}
      </p>
    </Card>
  );
}

/** The airdrop alerts in a line (A6), when there is something to do; nothing while they load. */
function AirdropAlerts({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element | null {
  const load = useCallback(() => api.airdropAlerts(tenantId), [tenantId]);
  const { data } = useApiData(load, cacheKey('airdrop-alerts', tenantId));
  return data ? <AlertsBanner data={data} /> : null;
}

function Home(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const selected = useSelectedWallet();
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const wallets = useApiData(loadWallets, cacheKey('wallets', tenantId));

  if (wallets.error !== undefined) return <Alert tone="error">{errorMessage(wallets.error)}</Alert>;
  if (!tenantId || !wallets.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const list = wallets.data.wallets;
  if (list.length === 0) return <EmptyState />;
  const wallet = list.find((w) => w.id === selected);
  if (selected !== undefined && !wallet) {
    return (
      <Alert tone="error">
        This wallet is not in your workspace any more.{' '}
        <Link href="/" className="underline">
          Show all wallets
        </Link>
      </Alert>
    );
  }
  if (wallet) {
    return (
      <PortfolioView
        key={wallet.id}
        tenantId={tenantId}
        walletId={wallet.id}
        totalLabel={`${wallet.label} · value`}
        aside={<WalletCard wallet={wallet} />}
      />
    );
  }
  return (
    <div className="space-y-4">
      <AirdropAlerts tenantId={tenantId} />
      <PortfolioView
        tenantId={tenantId}
        totalLabel="Total net worth"
        above={list.some((w) => w.managedWalletId !== null) ? <AgentsTile tenantId={tenantId} /> : undefined}
      />
    </div>
  );
}

/** Home: the whole portfolio, or one wallet picked from the header switcher (`/?wallet=<id>`). */
export default function PortfolioPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Home />
    </Suspense>
  );
}
