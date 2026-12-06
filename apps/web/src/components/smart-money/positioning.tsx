'use client';

import type {
  CoinPositioningView,
  PositionedTraderView,
  PositioningCoinResponse,
  PositioningSideView,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { formatAgo, shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { leanText, longPercent, shareText, sidesText, traderHref } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { TokenLogo } from '../token-logo.tsx';
import { Alert, Badge, Card, cn, ShowMore } from '../ui.tsx';
import { FollowButton } from './follow-button.tsx';

/** Coins shown before "Show more". */
const FIRST_COINS = 15;

/** The money held long (green) against short (red). */
export function SideBar({ side }: Readonly<{ side: Pick<PositioningSideView, 'longUsd' | 'shortUsd'> }>): JSX.Element {
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-red-400/70" aria-hidden="true">
      <div className="h-1.5 bg-emerald-400/70" style={{ width: `${String(longPercent(side))}%` }} />
    </div>
  );
}

function Change({ label, usd }: Readonly<{ label: string; usd: string | null }>): JSX.Element | null {
  const money = useMoney();
  if (usd === null) return null;
  const value = money.convert(usd);
  return (
    <span>
      {label} <span className={tone(value)}>{signed(value, money, 'compact')}</span>
    </span>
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

/** Who holds one coin: the best traders and the followed wallets, largest first. */
function CoinTraders({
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
      <ul className="divide-y divide-zinc-800">
        {detail.data.traders.map((trader) => (
          <TraderRow key={trader.address} trader={trader} tenantId={tenantId} canEdit={canEdit} onFollowed={followed} />
        ))}
      </ul>
    </div>
  );
}

function CoinRow({
  coin,
  open,
  onToggle,
  children,
}: Readonly<{
  coin: CoinPositioningView;
  open: boolean;
  onToggle: () => void;
  children: JSX.Element | null;
}>): JSX.Element {
  const money = useMoney();
  const main = coin.top ?? coin.followed;
  const net = main ? money.convert(main.netUsd) : 0;
  return (
    <li className="py-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 text-left"
      >
        <TokenLogo url={coin.logoUrl} symbol={coin.symbol} />
        <div className="min-w-0 space-y-1">
          <p className="truncate text-sm font-medium text-zinc-100">
            {coin.symbol} {coin.top ? <span className="font-normal text-zinc-500">· {sidesText(coin.top)}</span> : null}
          </p>
          {main ? <SideBar side={main} /> : null}
        </div>
        <div className="text-right tabular-nums">
          <p className={cn('text-sm', tone(net))}>{signed(net, money, 'compact')}</p>
          <p className="text-xs text-zinc-500">{main ? leanText(main) : ''}</p>
        </div>
      </button>
      <div className="mt-1.5 ml-11 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400 tabular-nums">
        {coin.top ? (
          <>
            <Change label="24h" usd={coin.top.change24h} />
            <Change label="7d" usd={coin.top.change7d} />
          </>
        ) : (
          <span>No top trader holds it</span>
        )}
        {coin.followed ? (
          <span>
            You follow: {sidesText(coin.followed)} ({signed(money.convert(coin.followed.netUsd), money, 'compact')})
          </span>
        ) : null}
      </div>
      {open && children ? <div className="mt-3 ml-11">{children}</div> : null}
    </li>
  );
}

/**
 * Positioning (ADR 0033, SM-2b): how the best analysed traders and the followed wallets hold each
 * coin on Hyperliquid, how it changed in a day and a week, and who holds it.
 */
export function Positioning({
  tenantId,
  canEdit,
  onFollowed,
}: Readonly<{ tenantId: string; canEdit: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const load = useCallback(() => api.positioning(tenantId), [tenantId]);
  const data = useApiData(load, cacheKey('smart-positioning', tenantId));
  const reload = data.reload;
  const followed = useCallback(async () => {
    await Promise.all([reload(), onFollowed()]);
  }, [reload, onFollowed]);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (data.error !== undefined) return <Alert tone="error">{errorMessage(data.error)}</Alert>;
  if (!data.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const { coins, topTraders, updatedAt } = data.data;
  const shown = all ? coins : coins.slice(0, FIRST_COINS);
  const description = [
    `${String(topTraders)} of the best analysed traders on Hyperliquid`,
    updatedAt ? `read ${formatAgo(updatedAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Card title="Where the best traders are" description={description}>
      {coins.length === 0 ? (
        <p className="text-sm text-zinc-400">
          The best traders are read every 15 minutes: their positioning shows up after the first reading.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-zinc-800">
            {shown.map((coin) => (
              <CoinRow
                key={coin.asset}
                coin={coin}
                open={open === coin.asset}
                onToggle={() => {
                  setOpen(open === coin.asset ? null : coin.asset);
                }}
              >
                {open === coin.asset ? (
                  <CoinTraders tenantId={tenantId} symbol={coin.symbol ?? ''} canEdit={canEdit} onFollowed={followed} />
                ) : null}
              </CoinRow>
            ))}
          </ul>
          <ShowMore
            hidden={coins.length - shown.length}
            open={all}
            onToggle={() => {
              setAll(!all);
            }}
            what="coins"
          />
        </>
      )}
      <p className="mt-4 text-xs text-zinc-500">
        Net = long minus short, in dollars. Tap a coin to see who holds it. A crowded side can also be a warning.
      </p>
    </Card>
  );
}
