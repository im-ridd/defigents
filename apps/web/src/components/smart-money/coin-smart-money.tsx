'use client';

import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { perpCoinName, shareText, sidesText, traderHref, tradersSides } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Card } from '../ui.tsx';
import { SideBar } from './holders.tsx';

/** Traders listed on the coin page. */
const SHOWN = 5;

function Traders({ tenantId, coin }: Readonly<{ tenantId: string; coin: string }>): JSX.Element | null {
  const money = useMoney();
  const load = useCallback(() => api.positioningCoin(tenantId, coin), [tenantId, coin]);
  const detail = useApiData(load, cacheKey('smart-positioning-coin', tenantId, coin));
  // A coin without a perp, or a failed read: the card is a bonus, it just stays away.
  const traders = detail.data?.traders ?? [];
  if (traders.length === 0) return null;
  const sides = tradersSides(traders);
  return (
    <Card title="Smart money" description={`On ${coin} perps: ${sidesText(sides)}`}>
      <SideBar side={sides} />
      <ul className="mt-3 divide-y divide-zinc-800">
        {traders.slice(0, SHOWN).map((t) => (
          <li key={t.address} className="flex items-center justify-between gap-3 py-2 text-sm">
            <Link
              prefetch={false}
              href={traderHref(t.address)}
              className="min-w-0 truncate text-zinc-100 hover:underline"
            >
              {t.name ?? shortAddress(t.address)}
            </Link>
            <span className="shrink-0 text-right text-xs text-zinc-400 tabular-nums">
              <span className={t.side === 'long' ? 'text-emerald-300' : 'text-red-300'}>
                {t.side === 'long' ? 'Long' : 'Short'} {money.format(t.valueUsd, 'compact')}
              </span>{' '}
              {shareText(t.accountShare)}
            </span>
          </li>
        ))}
      </ul>
      <Link
        href="/smart-money?tab=coins"
        className="mt-3 inline-block text-xs text-zinc-400 hover:text-zinc-100 hover:underline"
      >
        All coins in Smart Money →
      </Link>
    </Card>
  );
}

/**
 * The coin page's smart money card (ADR 0033): which of the best traders and followed wallets hold
 * the coin on Hyperliquid, and on which side. Nothing for a coin without a perp.
 */
export function CoinSmartMoney({
  tenantId,
  symbol,
}: Readonly<{ tenantId: string; symbol: string | null }>): JSX.Element | null {
  const coin = perpCoinName(symbol);
  return coin === undefined ? null : <Traders tenantId={tenantId} coin={coin} />;
}
