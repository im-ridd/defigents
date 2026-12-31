'use client';

import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { perpCoinName, sidesText, tradersSides } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Section } from '../ui.tsx';
import { SideBar } from './holders.tsx';

function Bets({ tenantId, coin }: Readonly<{ tenantId: string; coin: string }>): JSX.Element | null {
  const load = useCallback(() => api.positioningCoin(tenantId, coin), [tenantId, coin]);
  const detail = useApiData(load, cacheKey('smart-positioning-coin', tenantId, coin));
  // A coin without a perp, or a failed read: this part is a bonus, it just stays away.
  const best = detail.data?.traders.filter((t) => t.top) ?? [];
  if (best.length === 0) return null;
  const sides = tradersSides(best);
  return (
    <Section title="Best traders" hint={`On ${coin} perps: ${sidesText(sides)}`}>
      <SideBar side={sides} />
      <Link href="/market?tab=coins" className="mt-3 inline-block text-sm text-accent hover:text-ink">
        All coins in Market →
      </Link>
    </Section>
  );
}

/**
 * The best traders on the coin's page (ADR 0033): how many of them hold the coin on Hyperliquid, and
 * on which side. Nothing for a coin without a perp.
 */
export function CoinSmartMoney({
  tenantId,
  symbol,
}: Readonly<{ tenantId: string; symbol: string | null }>): JSX.Element | null {
  const coin = perpCoinName(symbol);
  return coin === undefined ? null : <Bets tenantId={tenantId} coin={coin} />;
}
