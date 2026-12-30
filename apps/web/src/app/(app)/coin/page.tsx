'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, type JSX } from 'react';
import { CoinEarnHint } from '@/components/coin/coin-earn-hint.tsx';
import { CoinHoldings } from '@/components/coin/coin-holdings.tsx';
import { CoinPnl } from '@/components/coin/coin-pnl.tsx';
import { CoinPrice } from '@/components/coin/coin-price.tsx';
import { RecentActivity } from '@/components/portfolio/recent-activity.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { CoinSmartMoney } from '@/components/smart-money/coin-smart-money.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Alert, Columns } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

/** How many of the coin's latest transactions the page shows; the Activity page has the rest. */
const RECENT = 15;

function CoinDetail(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const walletId = useSelectedWallet();
  const key = useSearchParams().get('key') ?? '';
  const load = useCallback(
    () => (tenantId ? api.portfolio(tenantId, { walletId, includeHidden: 'false' }) : Promise.resolve(undefined)),
    [tenantId, walletId],
  );
  const portfolio = useApiData(load, cacheKey('portfolio', tenantId, walletId, false));
  const money = useMoney(portfolio.data);
  const data = portfolio.data;
  if (!tenantId || !data) {
    return portfolio.error === undefined ? (
      <p className="text-sm text-mute">Loading…</p>
    ) : (
      <RefreshError requests={[portfolio]} />
    );
  }
  const coin = data.coins.find((c) => c.key === key);
  if (!coin) {
    return (
      <Alert tone="error">
        This coin is not in these wallets.{' '}
        <Link href={walletHref(walletId)} className="underline">
          Back to the portfolio
        </Link>
      </Alert>
    );
  }
  return (
    <div className="space-y-10">
      <div className="space-y-6">
        <Link href={walletHref(walletId)} className="inline-block text-sm text-sub hover:text-ink">
          ← Portfolio
        </Link>
        <RefreshError requests={[portfolio]} />
        <div className="flex items-center gap-3">
          <TokenLogo url={coin.logoUrl} symbol={coin.symbol} load={!coin.spam} />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-ink">{coin.name}</h1>
            <p className="text-sm text-sub tabular-nums">
              {formatAmount(coin.amount)} {coin.symbol ?? ''} · {money.format(coin.valueUsd)}
            </p>
          </div>
        </div>
        <CoinPrice tenantId={tenantId} coin={coin} />
      </div>
      <Columns
        side={
          <>
            <CoinPnl tenantId={tenantId} walletId={walletId} coin={coin} />
            <CoinHoldings coin={coin} data={data} />
            <CoinEarnHint tenantId={tenantId} walletId={walletId} coin={coin} />
            <CoinSmartMoney tenantId={tenantId} symbol={coin.symbol} />
          </>
        }
      >
        <RecentActivity
          tenantId={tenantId}
          walletId={walletId}
          limit={RECENT}
          assetIds={coin.assetIds.join(',')}
          hint={`${coin.name} moving in or out, on every network`}
          byDay
        />
      </Columns>
    </div>
  );
}

/** A coin of the portfolio: its price over time, and every network, token and wallet holding it. */
export default function CoinPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <CoinDetail />
    </Suspense>
  );
}
