'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { PortfolioView } from '@/components/portfolio-view.tsx';
import { Alert, Badge, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, formatDateTime } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';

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
    <header className="space-y-2">
      <Link href="/wallets" className="text-sm text-zinc-400 hover:text-zinc-100">
        ← All wallets
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{wallet.label}</h1>
        <Badge>{familyLabel(wallet.family)}</Badge>
        {wallet.tags.map((tag) => (
          <Badge key={tag} tone="good">
            {tag}
          </Badge>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all font-mono text-xs text-zinc-400">{wallet.address}</code>
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={copy}>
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

/** One wallet's own value, history and assets. */
export default function WalletPage(): JSX.Element {
  const { walletId } = useParams<{ walletId: string }>();
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const load = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const { data, error } = useApiData(load);

  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!tenantId || !data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const wallet = data.wallets.find((w) => w.id === walletId);
  if (!wallet) return <Alert tone="error">Wallet not found: it may have been removed.</Alert>;
  return (
    <div className="space-y-6">
      <WalletHeader wallet={wallet} />
      <PortfolioView
        tenantId={tenantId}
        walletId={wallet.id}
        totalLabel="Wallet value"
        pending={wallet.lastSnapshotAt === null}
      />
    </div>
  );
}
