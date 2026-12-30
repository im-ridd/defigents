'use client';

import type { CoinHolding, PnlCoin } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { cn, Empty, Facts, Section } from '@/components/ui.tsx';
import { formatDate } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { inCurrency, percentOf, signed, signedPercent, tone } from '@/lib/pnl.ts';
import { usePnl } from '@/lib/use-pnl.ts';
import { walletHref } from '@/lib/wallet-scope.ts';

/** The coin's profit and loss (Fase 4b): average price, cost, value, on what is held and realized. */
export function CoinPnl({
  tenantId,
  walletId,
  coin,
}: Readonly<{ tenantId: string; walletId: string | undefined; coin: CoinHolding }>): JSX.Element | null {
  const money = useMoney();
  const pnl = usePnl(tenantId, walletId);
  const figures = pnl.data?.coins.find((c) => c.key === coin.key);
  if (pnl.data && !figures) return null;
  return (
    <Section
      title="Profit and loss"
      actions={
        <Link href={walletHref(walletId, '/analytics')} className="text-sm text-accent hover:text-ink">
          All coins
        </Link>
      }
    >
      <RefreshError requests={[pnl]} className={figures ? 'mb-3' : ''} />
      {figures ? <Figures figures={figures} money={money} /> : null}
      {/* Worked out on the server the first time (several seconds): say so instead of showing nothing. */}
      {figures === undefined && pnl.error === undefined ? <Empty>Working out the profit and loss…</Empty> : null}
    </Section>
  );
}

function Figures({ figures, money }: Readonly<{ figures: PnlCoin; money: Money }>): JSX.Element {
  const unrealized = inCurrency(figures.unrealized, money);
  const cost = inCurrency(figures.cost, money);
  const average = inCurrency(figures.averagePrice, money);
  const realized = inCurrency(figures.realized, money);
  return (
    <>
      <p className={cn('text-3xl font-medium tracking-tight tabular-nums', tone(unrealized))}>
        {signed(unrealized, money)}
        <span className="ml-2 text-sm font-normal tracking-normal">{signedPercent(percentOf(unrealized, cost))}</span>
      </p>
      <p className="mt-1 mb-2 text-xs text-mute">On what you hold, against its average cost</p>
      <Facts
        rows={[
          { label: 'Average price', value: average === null ? '—' : money.formatAmount(average, 'fine') },
          { label: 'Cost', value: cost === null ? '—' : money.formatAmount(cost) },
          { label: 'Realized', value: signed(realized, money), className: tone(realized) },
        ]}
      />
      {figures.since === null ? null : (
        <p className="mt-3 text-xs text-warn/80">
          {figures.sinceShare === null ? 'Part' : `${figures.sinceShare}%`} of it is not in the transaction history (an
          exchange, a network without history): its cost is the price of {formatDate(figures.since)}, when the app first
          saw it.
        </p>
      )}
    </>
  );
}
