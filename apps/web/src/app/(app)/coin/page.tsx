'use client';

import type { AssetHolding, CoinHolding, HistoryRange, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { ActivityList } from '@/components/activity-list.tsx';
import { Change, RangePicker } from '@/components/range-picker.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { CandleChart, type Candle } from '@/components/candle-chart.tsx';
import { Alert, Card, Toggle } from '@/components/ui.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

/** The coin's own price: its native asset when it has one (BTC, not WBTC; STEEM, not Steem Power). */
function priceAsset(coin: CoinHolding): string | undefined {
  return coin.assetIds.find((id) => id.includes('/slip44:')) ?? coin.assetIds[0];
}

type ChartKind = 'line' | 'candles';
const KINDS: readonly { value: ChartKind; label: string }[] = [
  { value: 'line', label: 'Line' },
  { value: 'candles', label: 'Candles' },
];

function PriceCard({ tenantId, coin }: Readonly<{ tenantId: string; coin: CoinHolding }>): JSX.Element | null {
  const [range, setRange] = useState<HistoryRange>('30d');
  const [kind, setKind] = useState<ChartKind>('line');
  const [hovered, setHovered] = useState<ChartPoint | null>(null);
  const assetId = priceAsset(coin);
  const load = useCallback(
    () => (assetId ? api.priceHistory(tenantId, { assetId, range }) : Promise.resolve(undefined)),
    [tenantId, assetId, range],
  );
  const history = useApiData(load, cacheKey('price', tenantId, assetId, range));
  const prices = history.data?.points ?? [];
  const points: ChartPoint[] = prices.map((p) => ({ ts: p.ts, totalUsd: p.usd }));
  const candles: Candle[] = prices.map((p) => ({ ts: p.ts, open: p.open, high: p.high, low: p.low, close: p.usd }));
  const busy = history.data?.range !== range;
  const shownPrice = hovered?.totalUsd ?? coin.priceUsd;
  const upTo = hovered ? points.slice(0, points.indexOf(hovered) + 1) : points;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm text-zinc-400">{coin.name} price</p>
        <Toggle
          label="Chart"
          options={KINDS}
          value={kind}
          onChange={(next) => {
            setHovered(null);
            setKind(next);
          }}
        />
      </div>
      <p className="mt-1 text-3xl font-semibold tracking-tight text-zinc-50 tabular-nums">{formatUsd(shownPrice)}</p>
      <div className="mt-2 min-h-6">
        <Change points={upTo} range={range} />
      </div>
      <div className="-mx-4 mt-4 sm:-mx-6">
        {history.error === undefined ? (
          <PriceChart kind={kind} points={points} candles={candles} busy={busy} onActive={setHovered} />
        ) : (
          <p className="px-6 text-sm text-zinc-500">{errorMessage(history.error)}</p>
        )}
      </div>
      <div className="mt-3 flex justify-center">
        <RangePicker value={range} onChange={setRange} />
      </div>
    </Card>
  );
}

function PriceChart({
  kind,
  points,
  candles,
  busy,
  onActive,
}: Readonly<{
  kind: ChartKind;
  points: ChartPoint[];
  candles: Candle[];
  busy: boolean;
  onActive: (point: ChartPoint | null) => void;
}>): JSX.Element {
  if (kind === 'line') return <ValueChart points={points} busy={busy} onActive={onActive} />;
  return (
    <CandleChart
      candles={candles}
      busy={busy}
      onActive={(index) => {
        onActive(index === null ? null : (points[index] ?? null));
      }}
    />
  );
}

/** One token of the coin on one network, and the wallets holding it. */
function Holding({
  asset,
  network,
  labels,
}: Readonly<{ asset: AssetHolding; network: string; labels: ReadonlyMap<string, string> }>): JSX.Element {
  return (
    <li className="border-t border-zinc-800 py-3 first:border-t-0">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <TokenLogo url={asset.logoUrl} symbol={asset.symbol} load={!asset.spam} />
          <div className="min-w-0">
            <p className="truncate font-medium text-zinc-100">
              {asset.symbol ?? '?'} <span className="font-normal text-zinc-500">on {network}</span>
            </p>
            {asset.name ? <p className="truncate text-xs text-zinc-500">{asset.name}</p> : null}
          </div>
        </div>
        <div className="text-right">
          <p className="text-sm font-medium tabular-nums text-zinc-100">{formatUsd(asset.valueUsd)}</p>
          <p className="text-xs tabular-nums text-zinc-500">
            {formatAmount(asset.amount)} {asset.symbol ?? ''}
          </p>
        </div>
      </div>
      {asset.wallets.length > 0 ? (
        <ul className="mt-2 space-y-1 pl-11 text-xs">
          {asset.wallets.map((w) => (
            <li key={w.walletId} className="flex justify-between gap-4">
              <Link href={walletHref(w.walletId)} className="truncate text-zinc-400 hover:text-zinc-200">
                {labels.get(w.walletId) ?? 'Wallet'}
              </Link>
              <span className="tabular-nums text-zinc-400">
                {formatAmount(w.amount)} · {formatUsd(w.valueUsd)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function HoldingsCard({ coin, data }: Readonly<{ coin: CoinHolding; data: PortfolioResponse }>): JSX.Element {
  const networks = new Map(data.byChain.map((c) => [c.chainId, c.name]));
  const labels = new Map(data.byWallet.map((w) => [w.walletId, w.label]));
  const members = data.assets.filter((a) => coin.assetIds.includes(a.assetId));
  return (
    <Card title="Where you hold it">
      <ul>
        {members.map((asset) => (
          <Holding
            key={asset.assetId}
            asset={asset}
            network={networks.get(asset.chainId) ?? asset.chainId}
            labels={labels}
          />
        ))}
      </ul>
    </Card>
  );
}

/** How many of the coin's latest transactions the page shows; the Activity page has the rest. */
const RECENT = 15;

/** The latest transactions moving any token of the coin, on every network. */
function RecentActivity({
  tenantId,
  walletId,
  coin,
}: Readonly<{ tenantId: string; walletId: string | undefined; coin: CoinHolding }>): JSX.Element {
  const assetIds = coin.assetIds.join(',');
  const load = useCallback(
    () => api.activity(tenantId, { walletId, assetIds, limit: RECENT }),
    [tenantId, walletId, assetIds],
  );
  const recent = useApiData(load, cacheKey('coin-activity', tenantId, walletId, assetIds));
  return (
    <Card title="Recent activity" description={`${coin.name} moving in or out, on every network`}>
      {recent.error === undefined ? null : <Alert tone="error">{errorMessage(recent.error)}</Alert>}
      {recent.data ? (
        <ActivityList items={recent.data.items} showWallet={walletId === undefined} />
      ) : (
        <p className="text-sm text-zinc-500">Loading…</p>
      )}
      <Link
        href={walletHref(walletId, '/activity')}
        className="mt-4 inline-block text-sm text-zinc-400 hover:text-zinc-100"
      >
        All activity →
      </Link>
    </Card>
  );
}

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
  if (portfolio.error !== undefined) return <Alert tone="error">{errorMessage(portfolio.error)}</Alert>;
  const data = portfolio.data;
  if (!tenantId || !data) return <p className="text-sm text-zinc-500">Loading…</p>;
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
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href={walletHref(walletId)} className="text-sm text-zinc-400 hover:text-zinc-100">
          ← Portfolio
        </Link>
      </div>
      <div className="flex items-center gap-4">
        <TokenLogo url={coin.logoUrl} symbol={coin.symbol} load={!coin.spam} />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">{coin.name}</h1>
          <p className="text-sm text-zinc-400 tabular-nums">
            {formatAmount(coin.amount)} {coin.symbol ?? ''} · {formatUsd(coin.valueUsd)}
          </p>
        </div>
      </div>
      {/* Phones: price, holdings, activity. Wider: holdings in the right column beside both. */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <PriceCard tenantId={tenantId} coin={coin} />
        </div>
        <div className="min-w-0 lg:col-start-3 lg:row-span-2 lg:row-start-1">
          <HoldingsCard coin={coin} data={data} />
        </div>
        <div className="min-w-0 lg:col-span-2">
          <RecentActivity tenantId={tenantId} walletId={walletId} coin={coin} />
        </div>
      </div>
    </div>
  );
}

/** A coin of the portfolio: its price over time, and every network, token and wallet holding it. */
export default function CoinPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <CoinDetail />
    </Suspense>
  );
}
