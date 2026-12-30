'use client';

import { Suspense, useCallback, type JSX } from 'react';
import { Composition } from '@/components/analytics/composition.tsx';
import { NetworkFees } from '@/components/analytics/network-fees.tsx';
import { PnlTable } from '@/components/analytics/pnl-table.tsx';
import { PnlHeadline } from '@/components/analytics/profit-and-loss.tsx';
import { BackToPortfolio } from '@/components/portfolio/back-to-portfolio.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Columns, Empty, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { useMoney } from '@/lib/money.tsx';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePnl } from '@/lib/use-pnl.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

function Analytics(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const walletId = useSelectedWallet();
  const money = useMoney();
  const load = useCallback(
    () => (tenantId ? api.composition(tenantId, { walletId }) : Promise.resolve(undefined)),
    [tenantId, walletId],
  );
  const composition = useApiData(load, cacheKey('composition', tenantId, walletId));
  const pnl = usePnl(tenantId, walletId);
  const totalUsd = composition.data === undefined ? undefined : Number(composition.data.totalUsd);
  return (
    <Page
      width="full"
      title="Analytics"
      description="The profit and loss of your coins, how the portfolio is made and the fees you paid."
    >
      <div className="space-y-10">
        <div>
          <RefreshError requests={[pnl]} className={pnl.data ? 'mb-3' : ''} />
          {pnl.data ? <PnlHeadline data={pnl.data} money={money} /> : null}
          {pnl.data === undefined && pnl.error === undefined ? <Empty>Working out the profit and loss…</Empty> : null}
        </div>
        <Columns
          side={
            <>
              <RefreshError requests={[composition]} />
              {composition.data ? <Composition data={composition.data} money={money} /> : null}
              {composition.data === undefined && composition.error === undefined ? <Empty>Loading…</Empty> : null}
            </>
          }
          last={<NetworkFees tenantId={tenantId} walletId={walletId} />}
        >
          {pnl.data ? <PnlTable coins={pnl.data.coins} money={money} walletId={walletId} totalUsd={totalUsd} /> : null}
        </Columns>
      </div>
    </Page>
  );
}

/** Analytics of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function AnalyticsPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <div className="space-y-4 nav:space-y-0">
        <BackToPortfolio inMenu />
        <Analytics />
      </div>
    </Suspense>
  );
}
