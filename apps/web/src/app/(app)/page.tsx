'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { PortfolioView } from '@/components/portfolio-view.tsx';
import { Alert, Badge, Button, Card } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatDateTime } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';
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
function WalletHeader({ wallet }: Readonly<{ wallet: WalletSummary }>): JSX.Element {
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
    <header className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold tracking-tight">{wallet.label}</h1>
        <Badge>{familyLabel(wallet.family)}</Badge>
        {wallet.tags.map((tag) => (
          <Badge key={tag} tone="good">
            {tag}
          </Badge>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all font-mono text-xs text-zinc-400">{wallet.address}</code>
        <Button variant="ghost" className="px-2 py-0.5 text-xs" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="text-xs text-zinc-500">
        {wallet.lastSnapshotAt === null
          ? 'First check in progress…'
          : `Last snapshot ${formatDateTime(wallet.lastSnapshotAt)} · active networks: ${String(wallet.activeChains.length)}`}
      </p>
    </header>
  );
}

function Home(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const selected = useSelectedWallet();
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const wallets = useApiData(loadWallets);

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
      <div className="space-y-6">
        <WalletHeader wallet={wallet} />
        <PortfolioView
          key={wallet.id}
          tenantId={tenantId}
          walletId={wallet.id}
          totalLabel="Wallet value"
          pending={wallet.lastSnapshotAt === null}
        />
      </div>
    );
  }
  return (
    <PortfolioView
      tenantId={tenantId}
      totalLabel="Total net worth"
      pending={list.some((w) => w.lastSnapshotAt === null)}
    />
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
