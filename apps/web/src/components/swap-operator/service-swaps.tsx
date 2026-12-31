'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { SmallText } from '@/components/swap/quote-parts.tsx';
import { cn, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { amountOf, swapStatusText } from '@/lib/deposit-swap.ts';
import { formatDateTime } from '@/lib/format.ts';
import { useSession } from '@/lib/session.tsx';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { STAGES } from '@/lib/swap-costs.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Known = Readonly<{ swap: DepositSwapView; sell: DepositSwapCoinView; buy: DepositSwapCoinView }>;

function ServiceSwap({ swap, sell, buy }: Known): JSX.Element {
  return (
    <li className="py-3 text-sm">
      <p className="flex items-baseline justify-between gap-4 text-ink">
        <span className="font-medium">{swapProvider(swap.provider)}</span>
        <span className="shrink-0 text-xs text-mute">{formatDateTime(swap.createdAt)}</span>
      </p>
      <p className="text-ink tabular-nums">
        {amountOf(swap.sellAmount, sell)} → about {amountOf(swap.expectedBuy, buy)}
      </p>
      <p className={cn('text-xs', swapStatusText(swap, sell, buy).tone === 'warning' ? 'text-warn' : 'text-sub')}>
        {STAGES[swap.status.stage]}
      </p>
      <p className="text-xs text-sub">
        Reference <SmallText value={swap.reference} />
      </p>
    </li>
  );
}

/** The swaps another service holds: who it is and its reference, in case it has to be written to. The Swap page names nobody. */
export function ServiceSwaps(): JSX.Element | null {
  const { tenant } = useSession();
  const tenantId = tenant?.id ?? '';
  const load = useCallback(() => api.depositSwaps(tenantId), [tenantId]);
  const opened = useApiData(load, cacheKey('deposit-swaps', tenantId));
  const listed = useApiData(api.depositSwapCoins, cacheKey('deposit-swap-coins'));
  const coinOf = (asset: string): DepositSwapCoinView | undefined => listed.data?.coins.find((c) => c.asset === asset);
  const known = (opened.data?.swaps ?? []).flatMap((swap): Known[] => {
    const [sell, buy] = [coinOf(swap.sell), coinOf(swap.buy)];
    return !swap.signed && sell && buy ? [{ swap, sell, buy }] : [];
  });
  if (known.length === 0 && opened.error === undefined) return null;
  return (
    <Section title="Swaps of other services">
      <RefreshError requests={[opened, listed]} className="mb-3" />
      <ul className="divide-y divide-line">
        {known.map((one) => (
          <ServiceSwap key={one.swap.id} {...one} />
        ))}
      </ul>
    </Section>
  );
}
