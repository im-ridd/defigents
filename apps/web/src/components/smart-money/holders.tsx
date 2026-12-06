'use client';

import type { PositionedTraderView, PositioningCoinResponse, PositioningSideView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useId, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { longPercent, shareText, traderHref } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Alert, Badge } from '../ui.tsx';
import { FollowButton } from './follow-button.tsx';

/** The money held long (green) against short (red). */
export function SideBar({ side }: Readonly<{ side: Pick<PositioningSideView, 'longUsd' | 'shortUsd'> }>): JSX.Element {
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-red-400/70" aria-hidden="true">
      <div className="h-1.5 bg-emerald-400/70" style={{ width: `${String(longPercent(side))}%` }} />
    </div>
  );
}

/** "Net short $17.2M": a net exposure in words, coloured by its side. */
function NetWords({ usd }: Readonly<{ usd: string }>): JSX.Element {
  const money = useMoney();
  const value = money.convert(usd);
  const size = money.formatAmount(Math.abs(value), 'compact');
  if (value === 0) return <span className="text-zinc-300">Flat</span>;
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
        <NetWords usd={last.netUsd} /> <span className="text-xs text-zinc-500">now</span>
        <span className="text-zinc-600"> · </span>
        <span className="text-xs text-zinc-400">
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
          <polygon points={area} className="fill-emerald-400/30" clipPath={`url(#${clip}-up)`} />
          <polygon points={area} className="fill-red-400/30" clipPath={`url(#${clip}-down)`} />
          <line
            x1="0"
            x2="100"
            y1={zero}
            y2={zero}
            className="stroke-zinc-500"
            strokeWidth="1"
            strokeDasharray="2 2"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={line}
            fill="none"
            className="stroke-zinc-200"
            strokeWidth="1.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {top > 0 ? <span className="absolute top-0 left-1 text-[0.65rem] text-emerald-300/80">Long</span> : null}
        {bottom < 0 ? <span className="absolute bottom-0 left-1 text-[0.65rem] text-red-300/80">Short</span> : null}
      </div>
      <figcaption className="flex justify-between text-xs text-zinc-500">
        <span>7 days ago</span>
        <span>Best traders&apos; net bet (long minus short)</span>
        <span>now</span>
      </figcaption>
    </figure>
  );
}

function TraderRow({
  trader,
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{
  trader: PositionedTraderView;
  tenantId: string;
  canEdit: boolean;
  onFollowed: () => Promise<void>;
}>): JSX.Element {
  const money = useMoney();
  const pnl = money.convert(trader.unrealizedPnl);
  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Link
            prefetch={false}
            href={traderHref(trader.address)}
            className="truncate font-medium text-zinc-100 hover:underline"
          >
            {trader.name ?? shortAddress(trader.address)}
          </Link>
          {trader.top ? <Badge>Top trader</Badge> : null}
        </p>
        <p className="flex flex-wrap gap-x-3 text-xs text-zinc-400 tabular-nums">
          <span className={trader.side === 'long' ? 'text-emerald-300' : 'text-red-300'}>
            {trader.side === 'long' ? 'Long' : 'Short'} {money.format(trader.valueUsd, 'compact')}
          </span>
          {trader.accountShare === null ? null : <span>{shareText(trader.accountShare)}</span>}
          {trader.leverage === null ? null : <span>{trader.leverage}×</span>}
          {trader.entryPrice === null ? null : <span>entry {money.format(trader.entryPrice, 'fine')}</span>}
          <span className={tone(pnl)}>uPnL {signed(pnl, money, 'compact')}</span>
        </p>
      </div>
      <FollowButton
        tenantId={tenantId}
        address={trader.address}
        name={trader.name}
        followedId={trader.followedId}
        canEdit={canEdit}
        onFollowed={onFollowed}
      />
    </li>
  );
}

/**
 * Who holds one coin (ADR 0033): the best traders' net exposure over the week, then the best traders
 * and the followed wallets, largest first, each with its Follow button.
 */
export function CoinTraders({
  tenantId,
  symbol,
  canEdit,
  onFollowed,
}: Readonly<{ tenantId: string; symbol: string; canEdit: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const load = useCallback(() => api.positioningCoin(tenantId, symbol), [tenantId, symbol]);
  const detail = useApiData(load, cacheKey('smart-positioning-coin', tenantId, symbol));
  if (detail.error !== undefined) return <Alert tone="error">{errorMessage(detail.error)}</Alert>;
  if (!detail.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const followed = async (): Promise<void> => {
    await Promise.all([detail.reload(), onFollowed()]);
  };
  return (
    <div className="space-y-3">
      <NetHistory history={detail.data.history} />
      {detail.data.traders.length === 0 ? (
        <p className="text-sm text-zinc-400">None of the best traders or of your followed wallets holds it now.</p>
      ) : null}
      <ul className="divide-y divide-zinc-800">
        {detail.data.traders.map((trader) => (
          <TraderRow key={trader.address} trader={trader} tenantId={tenantId} canEdit={canEdit} onFollowed={followed} />
        ))}
      </ul>
    </div>
  );
}
