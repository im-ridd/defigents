'use client';

import { useCallback, type JSX, type ReactNode } from 'react';
import { useRangePreference } from '@/components/range-picker.tsx';
import { Columns, WorkArea } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { useMoney } from '@/lib/money.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { walletHref } from '@/lib/wallet-scope.ts';
import { Assets } from './assets.tsx';
import { RecentActivity } from './recent-activity.tsx';
import { Summary } from './summary.tsx';
import { WhereItIs } from './where-it-is.tsx';

/** Transactions shown here; the Activity page has them all. */
const RECENT_ACTIVITY = 6;

export type PortfolioViewProps = Readonly<{
  tenantId: string;
  /** One wallet's view; the whole workspace when absent. */
  walletId?: string;
  totalLabel: string;
  /** At the top of the side column: the selected wallet. */
  aside?: ReactNode;
}>;

/**
 * The workspace or one wallet: the total and its chart as wide as the page, then the coins with, on
 * their right, where the value is and what moved last. Phones: one column, in the same order.
 */
export function PortfolioView({ tenantId, walletId, totalLabel, aside }: PortfolioViewProps): JSX.Element {
  const [range, setRange] = useRangePreference('portfolio');
  const loadPortfolio = useCallback(
    () => api.portfolio(tenantId, { walletId, includeHidden: 'false' }),
    [tenantId, walletId],
  );
  const loadHistory = useCallback(() => api.history(tenantId, { walletId, range }), [tenantId, walletId, range]);
  const portfolio = useApiData(loadPortfolio, cacheKey('portfolio', tenantId, walletId, false));
  const history = useApiData(loadHistory, cacheKey('history', tenantId, walletId, range));
  const money = useMoney(portfolio.data);

  return (
    <div className="space-y-10">
      <WorkArea>
        <Summary
          label={totalLabel}
          portfolio={portfolio}
          money={money}
          history={history}
          range={range}
          onRange={setRange}
          analyticsHref={walletHref(walletId, '/analytics')}
        />
      </WorkArea>
      <Columns
        side={
          <>
            {aside}
            {portfolio.data ? <WhereItIs portfolio={portfolio.data} oneWallet={walletId !== undefined} /> : null}
            <RecentActivity tenantId={tenantId} walletId={walletId} limit={RECENT_ACTIVITY} />
          </>
        }
      >
        <Assets
          tenantId={tenantId}
          portfolio={portfolio}
          money={money}
          walletId={walletId}
          chartReady={history.data !== undefined || history.error !== undefined}
        />
      </Columns>
    </div>
  );
}
