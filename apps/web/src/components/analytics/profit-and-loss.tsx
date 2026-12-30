'use client';

import type { PnlResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { cn, Stat } from '@/components/ui.tsx';
import type { Money } from '@/lib/money.tsx';
import { inCurrency, percentOf, signed, signedPercent, tone } from '@/lib/pnl.ts';

/**
 * The headline of the profit and loss: on what is held (value against cost), and what sales and
 * swaps realized, in the currency chosen on the total.
 */
export function PnlHeadline({ data, money }: Readonly<{ data: PnlResponse; money: Money }>): JSX.Element {
  const unrealized = inCurrency(data.total.unrealized, money);
  const cost = inCurrency(data.total.cost, money);
  const value = inCurrency(data.total.value, money);
  const realized = inCurrency(data.total.realized, money);
  const written = (amount: number | null): string => (amount === null ? '—' : money.formatAmount(amount));
  return (
    <section className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
      <div className="min-w-0">
        <p className="text-sm text-sub">Profit and loss on the coins you hold</p>
        <p className={cn('mt-1', BIG_FIGURE, tone(unrealized))}>
          {unrealized === null ? '—' : <Figure amount={unrealized} money={money} signed />}
        </p>
        <p className="mt-2 text-sm text-sub">
          <span className={cn('tabular-nums', tone(unrealized))}>{signedPercent(percentOf(unrealized, cost))}</span> on
          what they cost
        </p>
      </div>
      <div className="grid grid-cols-2 gap-x-10 gap-y-5 max-sm:w-full sm:grid-cols-3">
        <Stat bare label="Value now" value={written(value)} hint="What you hold today" />
        <Stat bare label="Cost" value={written(cost)} hint="Average cost" />
        <Stat
          bare
          label="Realized"
          value={<span className={tone(realized)}>{signed(realized, money)}</span>}
          hint="By sales and swaps"
        />
      </div>
    </section>
  );
}
