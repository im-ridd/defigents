'use client';

import type { PositionedTraderView, PositioningCoinResponse, PositioningSideView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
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

/** The net exposure of the best traders over the week, around the zero line. */
function NetHistory({ history }: Readonly<{ history: PositioningCoinResponse['history'] }>): JSX.Element | null {
  if (history.length < 2) return null;
  const values = history.map((h) => Number(h.netUsd));
  const top = Math.max(...values, 0);
  const bottom = Math.min(...values, 0);
  const span = top - bottom || 1;
  const y = (value: number): number => ((top - value) / span) * 40;
  const points = values.map((v, i) => `${String((i / (values.length - 1)) * 100)},${String(y(v))}`).join(' ');
  return (
    <figure className="space-y-1">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-12 w-full" role="img" aria-label="Net exposure">
        <line x1="0" x2="100" y1={y(0)} y2={y(0)} className="stroke-zinc-700" strokeWidth="0.5" />
        <polyline
          points={points}
          fill="none"
          className="stroke-sky-400"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption className="text-xs text-zinc-500">Net exposure of the best traders, last 7 days</figcaption>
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
          <Link href={traderHref(trader.address)} className="truncate font-medium text-zinc-100 hover:underline">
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
