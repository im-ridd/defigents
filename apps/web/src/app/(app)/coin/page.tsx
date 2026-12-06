'use client';

import type { AssetHolding, CoinHolding, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type JSX } from 'react';
import { ActivityList } from '@/components/activity-list.tsx';
import { Change, RangePicker, useRangePreference } from '@/components/range-picker.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { CandleChart, type Candle } from '@/components/candle-chart.tsx';
import { CoinSmartMoney } from '@/components/smart-money/coin-smart-money.tsx';
import { Alert, Card, cn, ShowMore, Toggle } from '@/components/ui.tsx';
import { ValueChart, type ChartFormat, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { useFlagPreference, usePageState } from '@/lib/preferences.ts';
import { bestApy, firstOf } from '@/lib/earn-view.ts';
import { formatAmount, formatDate, formatPercent } from '@/lib/format.ts';
import { inCurrency, percentOf, signed, signedPercent, tone } from '@/lib/pnl.ts';
import { usePnl } from '@/lib/use-pnl.ts';
import { CURRENCY_NAMES, useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { earnHref, useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

/** The coin's own price: its native asset when it has one (BTC, not WBTC; STEEM, not Steem Power). */
function priceAsset(coin: CoinHolding): string | undefined {
  return coin.assetIds.find((id) => id.includes('/slip44:')) ?? coin.assetIds[0];
}

type ChartKind = 'line' | 'candles';
const KINDS: readonly { value: ChartKind; label: string }[] = [
  { value: 'line', label: 'Line' },
  { value: 'candles', label: 'Candles' },
];

/** How often the chart is read again while the exchange keeps its last candle open (ADR 0021). */
const LIVE_RELOAD_MS = 30_000;

/** Reads the chart again every 30 seconds while it follows the market and the page is in view. */
function useLivePrice(reload: () => Promise<unknown>, live: boolean): void {
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, LIVE_RELOAD_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reload, live]);
}

function PriceCard({ tenantId, coin }: Readonly<{ tenantId: string; coin: CoinHolding }>): JSX.Element | null {
  const [range, setRange] = useRangePreference('coin');
  // Line or candles: the choice is remembered on this device for every coin's chart.
  const [candlesChosen, setCandlesChosen] = useFlagPreference('chart-candles', false);
  const kind: ChartKind = candlesChosen ? 'candles' : 'line';
  const setKind = (next: ChartKind): void => {
    setCandlesChosen(next === 'candles');
  };
  const [hovered, setHovered] = useState<ChartPoint | null>(null);
  const assetId = priceAsset(coin);
  const load = useCallback(
    () => (assetId ? api.priceHistory(tenantId, { assetId, range }) : Promise.resolve(undefined)),
    [tenantId, assetId, range],
  );
  const history = useApiData(load, cacheKey('price', tenantId, assetId, range));
  const live = history.data?.source === 'binance-candles';
  useLivePrice(history.reload, live);
  const money = useMoney();
  const prices = history.data?.points ?? [];
  // In the currency chosen on the total, each point at the rate of its moment.
  const at = (usd: string, rates: (typeof prices)[number]['rates']): string => String(money.convert(usd, rates));
  const points: ChartPoint[] = prices.map((p) => ({ ts: p.ts, value: at(p.usd, p.rates) }));
  const candles: Candle[] = prices.map((p) => ({
    ts: p.ts,
    open: at(p.open, p.rates),
    high: at(p.high, p.rates),
    low: at(p.low, p.rates),
    close: at(p.usd, p.rates),
  }));
  const busy = history.data?.range !== range;
  // Found again by time: the points are rebuilt at every render.
  const index = hovered === null ? -1 : points.findIndex((p) => p.ts === hovered.ts);
  const active = points[index];
  // The newest close: with the exchange's candles, the price of the last minute.
  const fallback = coin.priceUsd === null ? null : String(money.convert(coin.priceUsd));
  const shownPrice = active?.value ?? points.at(-1)?.value ?? fallback;
  const upTo = active ? points.slice(0, index + 1) : points;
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
      <p className="mt-1 flex items-baseline gap-3">
        <span className="text-3xl font-semibold tracking-tight text-zinc-50 tabular-nums">
          {shownPrice === null ? '—' : money.formatAmount(Number(shownPrice), 'fine')}
        </span>
        {live && !hovered ? (
          <span
            className="flex items-center gap-1.5 text-xs text-emerald-300"
            title="Updated every minute from Binance"
          >
            <span
              aria-hidden
              className="size-1.5 animate-pulse rounded-full bg-emerald-400 motion-reduce:animate-none"
            />
            Live
          </span>
        ) : null}
      </p>
      <div className="mt-2 min-h-6">
        <Change
          points={upTo}
          range={range}
          format={(amount) => money.formatAmount(amount, 'fine')}
          unit={CURRENCY_NAMES[money.currency]}
        />
      </div>
      <div className="-mx-4 mt-4 sm:-mx-6">
        {history.error === undefined ? (
          <PriceChart
            kind={kind}
            points={points}
            candles={candles}
            busy={busy}
            onActive={setHovered}
            format={money.formatAmount}
          />
        ) : (
          <p className="px-6 text-sm text-zinc-500">{errorMessage(history.error)}</p>
        )}
      </div>
      <div className="mt-3 flex justify-center">
        <RangePicker value={range} onChange={setRange} />
      </div>
      {history.data ? (
        <p className="mt-3 text-center text-xs text-zinc-500">{sourceLine(history.data.source)}</p>
      ) : null}
    </Card>
  );
}

/** Where the chart's prices come from (ADR 0021). */
function sourceLine(source: string | null): string {
  if (source === 'binance-candles') return 'Prices from Binance';
  if (source === 'defillama-candles') return 'Prices from DefiLlama';
  return 'Prices from our own readings every 15 minutes';
}

function PriceChart({
  kind,
  points,
  candles,
  busy,
  onActive,
  format,
}: Readonly<{
  kind: ChartKind;
  points: ChartPoint[];
  candles: Candle[];
  busy: boolean;
  onActive: (point: ChartPoint | null) => void;
  format: ChartFormat;
}>): JSX.Element {
  if (kind === 'line') return <ValueChart points={points} busy={busy} onActive={onActive} format={format} />;
  return (
    <CandleChart
      candles={candles}
      busy={busy}
      format={format}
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
  const money = useMoney();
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
          <p className="text-sm font-medium tabular-nums text-zinc-100">{money.format(asset.valueUsd)}</p>
          <p className="text-xs tabular-nums text-zinc-500">
            {formatAmount(asset.amount)} {asset.symbol ?? ''}
          </p>
        </div>
      </div>
      {asset.wallets.length > 0 ? (
        <ul className="mt-2 space-y-1 pl-11 text-xs">
          {asset.wallets.map((w) => (
            <li key={w.walletId} className="flex justify-between gap-4">
              <Link href={walletHref(w.walletId)} className="min-w-0 truncate text-zinc-400 hover:text-zinc-200">
                {labels.get(w.walletId) ?? 'Wallet'}
              </Link>
              <span className="shrink-0 tabular-nums text-zinc-400">
                {formatAmount(w.amount)} · {money.format(w.valueUsd)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? '' : 's'}`;

/** Holdings listed before "Show more": the largest ones. */
const SHOWN_HOLDINGS = 3;

function HoldingsCard({ coin, data }: Readonly<{ coin: CoinHolding; data: PortfolioResponse }>): JSX.Element {
  const [all, setAll] = usePageState('coin-holdings-all', false);
  const networks = new Map(data.byChain.map((c) => [c.chainId, c.name]));
  const labels = new Map(data.byWallet.map((w) => [w.walletId, w.label]));
  // The API sends the holdings largest first.
  const members = data.assets.filter((a) => coin.assetIds.includes(a.assetId));
  const { shown, hidden } = firstOf(members, SHOWN_HOLDINGS, all);
  const chains = new Set(members.map((m) => m.chainId)).size;
  return (
    <Card title="Where you hold it" description={`${plural(members.length, 'token')} on ${plural(chains, 'network')}`}>
      <ul>
        {shown.map((asset) => (
          <Holding
            key={asset.assetId}
            asset={asset}
            network={networks.get(asset.chainId) ?? asset.chainId}
            labels={labels}
          />
        ))}
      </ul>
      <ShowMore
        hidden={hidden}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </Card>
  );
}

/**
 * A small hint, not a section: what the coin could earn at best, and a link to the Earn tab with
 * every idea (the same request and cache as the Earn page; a failure just leaves the hint out).
 */
function EarnHint({
  tenantId,
  walletId,
  coin,
}: Readonly<{ tenantId: string; walletId: string | undefined; coin: CoinHolding }>): JSX.Element | null {
  const load = useCallback(() => api.yieldSuggestions(tenantId, { walletId }), [tenantId, walletId]);
  const { data } = useApiData(load, cacheKey('yield-suggestions', tenantId, walletId));
  const money = useMoney();
  const ideas = (data?.suggestions ?? []).filter((s) => s.coinKey === coin.key);
  // The API sends the ideas paying the most in a year first.
  const best = ideas[0];
  if (!best) return null;
  return (
    <Link
      href={earnHref(best.mechanism, walletId)}
      className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-sm transition hover:bg-emerald-500/10"
    >
      <span className="min-w-0">
        <span className="font-medium text-emerald-300">
          Your {coin.symbol ?? 'coin'} could earn up to {formatPercent(bestApy(ideas))} APR
        </span>
        <span className="block truncate text-xs text-zinc-400">
          {best.protocolName}: about {money.format(best.yearlyUsd)} a year · {plural(ideas.length, 'idea')}
        </span>
      </span>
      <span className="shrink-0 text-xs font-medium text-zinc-300">See ideas ›</span>
    </Link>
  );
}

/** The coin's profit and loss (Fase 4b): average price, cost, value, on what is held and realized. */
function CoinPnl({
  tenantId,
  walletId,
  coin,
}: Readonly<{ tenantId: string; walletId: string | undefined; coin: CoinHolding }>): JSX.Element | null {
  const money = useMoney();
  const { data, error } = usePnl(tenantId, walletId);
  if (!data) {
    // Worked out on the server the first time (several seconds): say so instead of showing nothing.
    return error === undefined ? (
      <Card title="Profit and loss">
        <p className="text-sm text-zinc-500">Working out the profit and loss…</p>
      </Card>
    ) : null;
  }
  const figures = data.coins.find((c) => c.key === coin.key);
  if (!figures) return null;
  const unrealized = inCurrency(figures.unrealized, money);
  const cost = inCurrency(figures.cost, money);
  const average = inCurrency(figures.averagePrice, money);
  const realized = inCurrency(figures.realized, money);
  const rows: { label: string; value: string; className?: string }[] = [
    { label: 'Average price', value: average === null ? '—' : money.formatAmount(average, 'fine') },
    { label: 'Cost', value: cost === null ? '—' : money.formatAmount(cost) },
    { label: 'Realized', value: signed(realized, money), className: tone(realized) },
  ];
  return (
    <Card
      title="Profit and loss"
      actions={
        <Link href={walletHref(walletId, '/analytics')} className="text-sm text-zinc-400 hover:text-zinc-100">
          All coins
        </Link>
      }
    >
      <p className={cn('text-2xl font-semibold tracking-tight tabular-nums', tone(unrealized))}>
        {signed(unrealized, money)}
        <span className="ml-2 text-sm font-normal">{signedPercent(percentOf(unrealized, cost))}</span>
      </p>
      <p className="text-xs text-zinc-500">On what you hold, against its average cost</p>
      <dl className="mt-4 space-y-2 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4">
            <dt className="text-zinc-400">{r.label}</dt>
            <dd className={cn('tabular-nums text-zinc-100', r.className)}>{r.value}</dd>
          </div>
        ))}
      </dl>
      {figures.since === null ? null : (
        <p className="mt-3 text-xs text-amber-300/80">
          {figures.sinceShare === null ? 'Part' : `${figures.sinceShare}%`} of it is not in the transaction history (an
          exchange, a network without history): its cost is the price of {formatDate(figures.since)}, when the app first
          saw it.
        </p>
      )}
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
  const money = useMoney(portfolio.data);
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
            {formatAmount(coin.amount)} {coin.symbol ?? ''} · {money.format(coin.valueUsd)}
          </p>
        </div>
      </div>
      {/* Phones: one column (price, hint, holdings, activity); the left column's wrapper dissolves
          (display: contents) so its cards can be ordered with the holdings. Wider: two columns
          that each keep their own spacing, whatever the length of the other. */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-3 lg:items-start">
        <div className="contents lg:col-span-2 lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          <div className="order-1 min-w-0 lg:order-none">
            <PriceCard tenantId={tenantId} coin={coin} />
          </div>
          <div className="order-2 min-w-0 empty:hidden lg:order-none">
            <EarnHint tenantId={tenantId} walletId={walletId} coin={coin} />
          </div>
          <div className="order-4 min-w-0 lg:order-none">
            <RecentActivity tenantId={tenantId} walletId={walletId} coin={coin} />
          </div>
        </div>
        <div className="order-3 flex min-w-0 flex-col gap-6 lg:order-none">
          <HoldingsCard coin={coin} data={data} />
          <CoinPnl tenantId={tenantId} walletId={walletId} coin={coin} />
          <CoinSmartMoney tenantId={tenantId} symbol={coin.symbol} />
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
