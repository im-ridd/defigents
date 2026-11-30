'use client';

import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { PortfolioView } from '@/components/portfolio-view.tsx';
import { Alert, Card } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';

function EmptyState(): JSX.Element {
  return (
    <Card title="No wallets yet" description="Add an address to see balances and net worth across every network.">
      <Link href="/wallets" className="text-sm text-emerald-400 hover:underline">
        Add a wallet →
      </Link>
    </Card>
  );
}

export default function PortfolioPage(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const wallets = useApiData(loadWallets);

  if (wallets.error !== undefined) return <Alert tone="error">{errorMessage(wallets.error)}</Alert>;
  if (!tenantId || !wallets.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (wallets.data.wallets.length === 0) return <EmptyState />;
  const pending = wallets.data.wallets.some((w) => w.lastSnapshotAt === null);
  return <PortfolioView tenantId={tenantId} totalLabel="Total net worth" pending={pending} />;
}
