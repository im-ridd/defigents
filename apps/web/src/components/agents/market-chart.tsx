'use client';

import type { VenueCandlesRange, VenueCandlesResponse, VenueMarketsResponse } from '@defigents/api-contract';
import { useCallback, useMemo, type JSX } from 'react';
import { CandleChart } from '@/components/candle-chart.tsx';
import { UNDER_CHART } from '@/components/range-picker.tsx';
import { Toggle } from '@/components/ui.tsx';
import { formatPrice, formatUsd } from '@/lib/format.ts';
import { useChoicePreference } from '@/lib/preferences.ts';
import { withLiveClose, type ChartLevel } from '@/lib/price-chart.ts';
import { openMarkets } from '@/lib/ticket-form.ts';
import { coinOf } from '@/lib/trade.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';

/** Reads a market's candles for a range: the API's call, bound to the wallet. */
export type LoadCandles = (market: string, range: VenueCandlesRange) => Promise<VenueCandlesResponse>;

const RANGES: readonly { value: VenueCandlesRange; label: string }[] = [
  { value: '1d', label: '1D' },
  { value: '1w', label: '1W' },
  { value: '1m', label: '1M' },
];
const RANGE_KEYS = RANGES.map((r) => r.value);

/** New candles come by themselves; between two readings the last one follows the mark. */
const CANDLES_POLL_MS = 60_000;

/** The market's name as a button, over the system's own list: the list tells the price of each, too. */
function MarketSelect({
  markets,
  value,
  onChange,
}: Readonly<{
  markets: VenueMarketsResponse;
  value: string;
  onChange: (market: string) => void;
}>): JSX.Element {
  return (
    <span className="relative inline-flex items-center gap-2 rounded-lg bg-strong px-3.5 py-2.5 text-sm font-semibold text-ink focus-within:outline-2 focus-within:outline-accent hover:bg-edge">
      <span aria-hidden>{coinOf(value)}-USD</span>
      <svg viewBox="0 0 16 16" className="size-3.5 text-sub" aria-hidden="true">
        <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
      <select
        aria-label="Market"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="absolute inset-0 w-full cursor-pointer bg-page text-ink opacity-0"
      >
        {openMarkets(markets).map((m) => (
          <option key={m.market} value={m.market} disabled={m.mark === null}>
            {m.symbol}-USD {m.mark === null ? '(no price)' : `· ${formatUsd(m.mark)}`}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Whether the price beside it is that of now: it is read again every few seconds while it shows (3-10i). */
function LiveMark({ stale }: Readonly<{ stale: boolean }>): JSX.Element {
  if (stale) return <span className="text-xs text-warn">Not updating right now</span>;
  return (
    <span className="flex items-center gap-1.5 text-xs text-gain" title="Mark price, live">
      <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-gain motion-reduce:animate-none" />
      Live
    </span>
  );
}

/** The market of an order and its price now. */
export function MarketBar({
  markets,
  stale,
  value,
  onChange,
}: Readonly<{
  markets: VenueMarketsResponse;
  /** The last reading of the markets failed. */
  stale: boolean;
  value: string;
  onChange: (market: string) => void;
}>): JSX.Element {
  const mark = markets.markets.find((m) => m.market === value)?.mark ?? null;
  const closeOnly = markets.markets.length - openMarkets(markets).length;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <MarketSelect markets={markets} value={value} onChange={onChange} />
        <span className="text-3xl font-medium tracking-tight text-ink tabular-nums">
          {mark === null ? '—' : formatPrice(mark)}
        </span>
        <LiveMark stale={stale} />
      </div>
      {closeOnly > 0 ? (
        <p className="mt-2 text-xs text-mute">
          Coins with enough trades only: on the other {closeOnly} markets you can close, not open.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The candles of a market over the range chosen (Agents 3-10c), with the lines of a position and of
 * an order. A line beyond the prices is written at the edge with an arrow.
 */
export function MarketChart({
  market,
  mark,
  levels,
  tall = false,
  loadCandles,
}: Readonly<{
  market: string;
  /** The live mark: the chart's last candle closes at it. */
  mark: string | null;
  levels: readonly ChartLevel[];
  /** The chart of the page, not of a sheet: taller, and as wide as a phone. */
  tall?: boolean;
  loadCandles: LoadCandles;
}>): JSX.Element {
  const [range, setRange] = useChoicePreference<VenueCandlesRange>('agents-perp-range', RANGE_KEYS, '1d');
  const load = useCallback(() => loadCandles(market, range), [loadCandles, market, range]);
  const { data, error, reload } = useApiData(load, cacheKey('venue-candles', market, range));
  usePoll(reload, CANDLES_POLL_MS, true);
  // The candles come with the market asked: the mark of another market must not close them.
  const current = data?.market === market;
  const candles = useMemo(
    () => (current ? [...withLiveClose(data.candles, mark)] : (data?.candles ?? [])),
    [current, data, mark],
  );
  return (
    <div>
      {data === undefined && error !== undefined ? (
        <p className="py-12 text-center text-sm text-mute">No chart right now.</p>
      ) : (
        <div className={tall ? '-mx-4 nav:mx-0' : undefined}>
          <CandleChart
            candles={candles}
            busy={data?.market !== market || data.range !== range}
            format={(value) => formatPrice(String(value))}
            levels={current ? levels : undefined}
            tall={tall}
          />
        </div>
      )}
      <Toggle
        label="Chart range"
        options={RANGES}
        value={range}
        onChange={setRange}
        className={tall ? UNDER_CHART : 'mt-2 w-fit'}
      />
    </div>
  );
}
