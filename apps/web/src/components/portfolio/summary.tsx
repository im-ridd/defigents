'use client';

import type { HistoryRange, HistoryResponse, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { Change, RangePicker, UNDER_CHART } from '@/components/range-picker.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { cn } from '@/components/ui.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { formatDateTime } from '@/lib/format.ts';
import { CURRENCY_NAMES, type Money } from '@/lib/money.tsx';
import { reasonText } from '@/lib/rebuilt.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

const NO_POINTS: HistoryResponse['points'] = [];

const list = (names: readonly string[]): string => new Intl.ListFormat('en-US').format(names);

/** How the chart was built before the wallets were added (rebuilt from the history, block 4d), line by line. */
function rebuiltLines(rebuilt: HistoryResponse['rebuilt'] | undefined, money: Money): string[] {
  if (!rebuilt) return [];
  const lines: string[] = [];
  if (rebuilt.before !== null) {
    lines.push(
      'Past values are rebuilt from the transaction history, backwards from the latest balances read, back to the first transaction of each wallet.',
    );
  }
  if (rebuilt.reasons.length > 0) {
    lines.push(`Approximate on ${list(rebuilt.approximate)}, compared with the latest balance read:`);
    lines.push(...rebuilt.reasons.map((r) => reasonText(r, (usd) => money.format(usd))));
  }
  if (rebuilt.loading.length > 0) {
    lines.push(
      `Still reading the history of ${list(rebuilt.loading)}: until it is done, their value starts on the first day their balance was read.`,
    );
  }
  return lines;
}

/** When the balances were read; nothing while they load, nor for holdings entered by hand, never read. */
function updatedText(data: PortfolioResponse | undefined): string | null {
  if (data === undefined) return null;
  if (data.asOf !== null) return `Updated ${formatDateTime(data.asOf)}`;
  return data.coins.length > 0 ? null : 'Not read yet';
}

/**
 * Under the chart: when it was last updated, always in place (the line no longer comes and goes
 * while another period loads), and how it was built behind a small button: the notes on networks
 * still being read or approximate, marked with an amber dot.
 */
function ChartFooter({
  portfolio,
  history,
  money,
}: Readonly<{
  portfolio: ApiData<PortfolioResponse>;
  history: ApiData<HistoryResponse>;
  money: Money;
}>): JSX.Element {
  const { data } = portfolio;
  const rebuilt = history.data?.rebuilt;
  const [open, setOpen] = useState(false);
  const lines = rebuiltLines(rebuilt, money);
  const updated = updatedText(data);
  const caveat = (rebuilt?.approximate.length ?? 0) > 0 || (rebuilt?.loading.length ?? 0) > 0;
  return (
    <div className="mt-3 text-xs text-mute">
      <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1">
        {updated === null ? null : <span>{updated}</span>}
        {lines.length > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
            className="flex items-center gap-1.5 rounded text-sub hover:text-ink"
          >
            {caveat ? <span aria-hidden className="size-1.5 rounded-full bg-warn" /> : null}
            About this chart
          </button>
        ) : null}
      </div>
      {data?.late.map((chain) => (
        <p key={chain.chainId} className="mt-1 text-warn">
          {chain.name} not read since {formatDateTime(chain.since)}: its last known amounts are shown.
        </p>
      ))}
      <RefreshError requests={history.data ? [portfolio, history] : [portfolio]} className="mt-1" />
      {open && lines.length > 0 ? (
        <div className="mt-2 max-w-3xl space-y-1">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The way to the analytics (profit and loss, composition, fees): a pie chart. */
function AnalyticsButton({ href }: Readonly<{ href: string }>): JSX.Element {
  return (
    <Link
      href={href}
      aria-label="Analytics"
      title="Analytics"
      className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-sub hover:border-edge hover:text-accent"
    >
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-9-9v9z" />
        <path d="M15 3.5A9 9 0 0 1 20.5 9H15z" />
      </svg>
    </Link>
  );
}

/** The chart, or why there is none: the total above it does not depend on it. */
function HistoryChart({
  history,
  points,
  range,
  money,
  onActive,
}: Readonly<{
  history: ApiData<HistoryResponse>;
  points: ChartPoint[];
  range: HistoryRange;
  money: Money;
  onActive: (point: ChartPoint | null) => void;
}>): JSX.Element {
  if (history.data === undefined && history.error !== undefined) {
    return <RefreshError requests={[history]} className="px-4 py-12 text-center" />;
  }
  return (
    <ValueChart points={points} busy={history.data?.range !== range} onActive={onActive} format={money.formatAmount} />
  );
}

/**
 * Total, change and the value chart: the first thing on the page, as wide as it is. Over the chart the
 * figures are the ones of that point. The total is in dollars, euros or bitcoin: a click moves to the
 * next, for every value of the page (remembered on this device).
 */
export function Summary({
  label,
  portfolio,
  money,
  history,
  range,
  onRange,
  analyticsHref,
}: Readonly<{
  label: string;
  analyticsHref: string;
  portfolio: ApiData<PortfolioResponse>;
  money: Money;
  history: ApiData<HistoryResponse>;
  range: HistoryRange;
  onRange: (r: HistoryRange) => void;
}>): JSX.Element {
  const [hovered, setHovered] = useState<ChartPoint | null>(null);
  // Each point in the currency shown, at the rate of its moment.
  const points: ChartPoint[] = (history.data?.points ?? NO_POINTS).map((p) => ({
    ts: p.ts,
    value: String(money.convert(p.totalUsd, p.rates)),
  }));
  // Found again by time: the points are rebuilt at every render (and on a change of currency).
  const at = hovered === null ? -1 : points.findIndex((p) => p.ts === hovered.ts);
  const active = points[at];
  const now = portfolio.data === undefined ? null : money.convert(portfolio.data.totalUsd);
  const total = active ? Number(active.value) : now;
  return (
    <section>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-sub">{label}</p>
          <button
            type="button"
            onClick={money.cycle}
            title={`Show in ${CURRENCY_NAMES[money.next]}`}
            className={cn('mt-1 block rounded-lg text-left text-ink hover:text-accent', BIG_FIGURE)}
          >
            {total === null ? (
              noFigure(portfolio)
            ) : (
              <Figure amount={total} money={money} still={active !== undefined} />
            )}
          </button>
          <div className="mt-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
            <Change
              points={active ? points.slice(0, at + 1) : points}
              range={range}
              format={(amount) => money.formatAmount(amount, 'fine')}
              unit={CURRENCY_NAMES[money.currency]}
            />
            {/* The moment under the pointer; the last update is under the chart. */}
            {active ? <span className="text-xs text-mute">{formatDateTime(active.ts)}</span> : null}
          </div>
        </div>
        <AnalyticsButton href={analyticsHref} />
      </div>
      <div className="-mx-4 mt-4 nav:mx-0">
        <HistoryChart history={history} points={points} range={range} money={money} onActive={setHovered} />
      </div>
      <RangePicker value={range} onChange={onRange} className={UNDER_CHART} />
      <ChartFooter portfolio={portfolio} history={history} money={money} />
    </section>
  );
}
