'use client';

import Link from 'next/link';
import { Suspense, useCallback, type JSX } from 'react';
import { AlertsBanner } from '@/components/airdrops/alerts.tsx';
import { PortfolioTabs } from '@/components/portfolio/portfolio-tabs.tsx';
import { PortfolioView } from '@/components/portfolio/portfolio-view.tsx';
import { WalletDetails } from '@/components/portfolio/wallet-details.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

function EmptyState(): JSX.Element {
  return (
    <Section title="No wallets yet" hint="Add an address to see balances and net worth across every network.">
      <Link href="/wallets" className="text-sm text-accent hover:underline">
        Add a wallet →
      </Link>
    </Section>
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

  if (!tenantId) return <p className="text-sm text-mute">Loading…</p>;
  // The portfolio is asked for right away, next to the wallets: waiting for them made it later.
  const list = wallets.data?.wallets;
  if (list?.length === 0) return <EmptyState />;
  const wallet = list?.find((w) => w.id === selected);
  if (selected !== undefined && list && !wallet) {
    return (
      <Alert tone="error">
        This wallet is not in your workspace any more.{' '}
        <Link href="/" className="underline">
          Show all wallets
        </Link>
      </Alert>
    );
  }
  if (selected !== undefined) {
    return (
      <PortfolioView
        key={selected}
        tenantId={tenantId}
        walletId={selected}
        totalLabel={wallet ? `${wallet.label} · value` : 'Value'}
        aside={wallet ? <WalletDetails wallet={wallet} /> : <RefreshError requests={[wallets]} />}
      />
    );
  }
  return (
    <div className="space-y-4">
      <AirdropAlerts tenantId={tenantId} />
      <PortfolioView tenantId={tenantId} totalLabel="Total net worth" />
    </div>
  );
}

/** Home: the whole portfolio, or one wallet picked from the header switcher (`/?wallet=<id>`). */
export default function PortfolioPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <PortfolioTabs tab="overview">
        <Home />
      </PortfolioTabs>
    </Suspense>
  );
}
