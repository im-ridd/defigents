'use client';

import type { PositioningCoinResponse, PositioningSideView } from '@defigents/api-contract';
import { useCallback, useId, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { useMoney } from '@/lib/money.tsx';
import { tone } from '@/lib/pnl.ts';
import { longPercent } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { RefreshError } from '../refresh-error.tsx';
import { TwoSides } from './figures.tsx';

/** The money held long (green) against short (red). */
export function SideBar({ side }: Readonly<{ side: Pick<PositioningSideView, 'longUsd' | 'shortUsd'> }>): JSX.Element {
  return <TwoSides percent={longPercent(side)} thin />;
}

/** "Net short $17.2M": a net exposure in words, coloured by its side. */
function NetWords({ usd }: Readonly<{ usd: string }>): JSX.Element {
  const money = useMoney();
  const value = money.convert(usd);
  const size = money.formatAmount(Math.abs(value), 'compact');
  if (value === 0) return <span className="text-sub">Flat</span>;
  return <span className={tone(value)}>{[value > 0 ? 'Net long' : 'Net short', size].join(' ')}</span>;
}

/**
 * The best traders' net bet on the coin over the week: green above the zero line when they lean
 * long, red under it when they lean short, with today's and last week's figure in words.
 */
function NetHistory({ history }: Readonly<{ history: PositioningCoinResponse['history'] }>): JSX.Element | null {
  // An id fit for url(#…): React's ids may hold characters a CSS reference does not take.
  const clip = useId().replaceAll(/[^\w-]/g, '');
  const first = history[0];
  const last = history.at(-1);
  if (history.length < 2 || !first || !last) return null;
  const values = history.map((h) => Number(h.netUsd));
  const top = Math.max(...values, 0);
  const bottom = Math.min(...values, 0);
  const span = top - bottom || 1;
  const y = (value: number): number => ((top - value) / span) * 40;
  const zero = y(0);
  const x = (i: number): number => (i / (values.length - 1)) * 100;
  const line = values.map((v, i) => `${String(x(i))},${String(y(v))}`).join(' ');
  const area = `0,${String(zero)} ${line} 100,${String(zero)}`;
  return (
    <figure className="space-y-2">
      <p className="text-sm">
        <NetWords usd={last.netUsd} /> <span className="text-xs text-mute">now</span>
        <span className="text-mute"> · </span>
        <span className="text-xs text-sub">
          a week ago <NetWords usd={first.netUsd} />
        </span>
      </p>
      <div className="relative">
        <svg
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          className="h-20 w-full"
          role="img"
          aria-label="Net bet, last 7 days"
        >
          <defs>
            <clipPath id={`${clip}-up`}>
              <rect x="0" y="0" width="100" height={zero} />
            </clipPath>
            <clipPath id={`${clip}-down`}>
              <rect x="0" y={zero} width="100" height={40 - zero} />
            </clipPath>
          </defs>
          <polygon points={area} className="fill-gain/30" clipPath={`url(#${clip}-up)`} />
          <polygon points={area} className="fill-loss/30" clipPath={`url(#${clip}-down)`} />
          <line
            x1="0"
            x2="100"
            y1={zero}
            y2={zero}
            className="stroke-mute"
            strokeWidth="1"
            strokeDasharray="2 2"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={line}
            fill="none"
            className="stroke-ink"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {top > 0 ? <span className="absolute top-0 left-1 text-tiny text-gain/80">Long</span> : null}
        {bottom < 0 ? <span className="absolute bottom-0 left-1 text-tiny text-loss/80">Short</span> : null}
      </div>
      <figcaption className="flex justify-between text-xs text-mute">
        <span>7 days ago</span>
        <span>Best traders&apos; net bet (long minus short)</span>
        <span>now</span>
      </figcaption>
    </figure>
  );
}

/** How the best traders' net bet on one coin moved over the week (ADR 0033); nothing about who they are. */
export function BestTradersBet({ tenantId, symbol }: Readonly<{ tenantId: string; symbol: string }>): JSX.Element {
  const load = useCallback(() => api.positioningCoin(tenantId, symbol), [tenantId, symbol]);
  const detail = useApiData(load, cacheKey('smart-positioning-coin', tenantId, symbol));
  if (!detail.data && detail.error !== undefined) return <RefreshError requests={[detail]} />;
  if (!detail.data) return <p className="text-sm text-mute">Loading…</p>;
  return <NetHistory history={detail.data.history} />;
}
