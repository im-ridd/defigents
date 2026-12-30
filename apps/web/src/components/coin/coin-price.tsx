'use client';

import type { CoinHolding } from '@defigents/api-contract';
import { useCallback, useEffect, useState, type JSX } from 'react';
import { CandleChart, type Candle } from '@/components/candle-chart.tsx';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { Change, RangePicker, useRangePreference } from '@/components/range-picker.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { cn, Toggle } from '@/components/ui.tsx';
import { ValueChart, type ChartFormat, type ChartPoint } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { CURRENCY_NAMES, useMoney } from '@/lib/money.tsx';
import { useFlagPreference } from '@/lib/preferences.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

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

/**
 * The coin's price and its chart, a line or candles, as wide as the page: over the chart the figures
 * are the ones of that point.
 */
export function CoinPrice({ tenantId, coin }: Readonly<{ tenantId: string; coin: CoinHolding }>): JSX.Element {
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
    <section>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <p className="text-sm text-sub">{coin.name} price</p>
          <p className={cn('mt-1', BIG_FIGURE)}>
            {shownPrice === null ? (
              '—'
            ) : (
              <Figure amount={Number(shownPrice)} money={money} style="fine" still={active !== undefined} />
            )}
          </p>
          <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
            <Change
              points={upTo}
              range={range}
              format={(amount) => money.formatAmount(amount, 'fine')}
              unit={CURRENCY_NAMES[money.currency]}
            />
            {live && !hovered ? <LiveMark /> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full">
          <Toggle
            label="Chart"
            options={KINDS}
            value={kind}
            onChange={(next) => {
              setHovered(null);
              setKind(next);
            }}
          />
          <RangePicker value={range} onChange={setRange} className="max-sm:w-full max-sm:justify-between" />
        </div>
      </div>
      <div className="-mx-4 mt-4 nav:mx-0">
        {history.data === undefined && history.error !== undefined ? (
          <RefreshError requests={[history]} className="px-4 py-12 text-center" />
        ) : (
          <PriceChart
            kind={kind}
            points={points}
            candles={candles}
            busy={busy}
            onActive={setHovered}
            format={money.formatAmount}
          />
        )}
      </div>
      {history.data ? (
        <>
          <p className="mt-3 text-xs text-mute">{sourceLine(history.data.source)}</p>
          <RefreshError requests={[history]} className="mt-1" />
        </>
      ) : null}
    </section>
  );
}

/** The chart follows the exchange's candle still open. */
function LiveMark(): JSX.Element {
  return (
    <span className="flex items-center gap-1.5 text-xs text-gain" title="Updated every minute from Binance">
      <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-gain motion-reduce:animate-none" />
      Live
    </span>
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
