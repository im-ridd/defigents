'use client';

import type { DepositSwapCoinView, DepositSwapQuoteResponse, DepositSwapRouteView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { cn, Fold, Toggle } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { swapRate } from '@/lib/agents-swap.ts';
import {
  arrivalTime,
  bestRoute,
  marketGap,
  marketGapUsd,
  missingReason,
  shareUsd,
  shortTime,
} from '@/lib/deposit-swap.ts';
import { formatAmount, formatPercent } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { swapProvider } from '@/lib/swap-comparison.ts';

export function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-zinc-400">{label}</dt>
      <dd className="text-right text-zinc-100 tabular-nums">{children}</dd>
    </div>
  );
}

/** The best route read back: the rate, the least that arrives, what it costs and when it arrives. */
export function QuoteDetails({
  route,
  amount,
  sentUsd,
  sell,
  buy,
  money,
}: Readonly<{
  route: DepositSwapRouteView;
  /** Base units sent, and what they are worth. */
  amount: string;
  sentUsd: string | null;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  money: Money;
}>): JSX.Element {
  const rate = swapRate(amount, sell.decimals, route.expectedBuy, buy.decimals);
  return (
    <dl className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3 text-sm">
      <Row label="Rate">{rate === null ? '—' : `1 ${sell.symbol} ≈ ${formatAmount(rate)} ${buy.symbol}`}</Row>
      <Row label="At least">
        {formatAmount(fromBaseUnits(route.minBuy, buy.decimals))} {buy.symbol}
        <span className="block text-xs text-zinc-500">or your {sell.symbol} comes back</span>
      </Row>
      <Row label="Vs market price">
        {route.cost === null ? 'Unknown' : (marketGapUsd(route.cost, sentUsd, money.format) ?? marketGap(route.cost))}
        {route.cost === null ? null : (
          <span className="block text-xs text-zinc-500">{marketGap(route.cost)}, all costs in</span>
        )}
      </Row>
      <Row label="Arrives in">{arrivalTime(route.seconds)}</Row>
    </dl>
  );
}

const FEES = [
  { value: 'none', label: 'No fee' },
  { value: 'ours', label: 'With our 1%' },
] as const;

const CELL = 'py-2 pr-3 align-top last:pr-0';

function RouteRow({
  route,
  best,
  buy,
  sentUsd,
  money,
}: Readonly<{
  route: DepositSwapRouteView;
  best: boolean;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  money: Money;
}>): JSX.Element {
  const keptUsd = shareUsd(route.kept, sentUsd);
  return (
    <tr className="border-t border-zinc-800">
      <th scope="row" className={cn(CELL, 'text-left font-normal')}>
        <span className="block font-medium text-zinc-100">{swapProvider(route.provider)}</span>
        {best ? <span className="block text-xs text-emerald-300">Shown above</span> : null}
        {route.opens ? null : <span className="block text-xs text-zinc-500">Price only</span>}
      </th>
      <td className={cn(CELL, 'text-right tabular-nums')}>
        <span className="block">
          {formatAmount(fromBaseUnits(route.expectedBuy, buy.decimals))} {buy.symbol}
        </span>
        <span className="block text-xs text-zinc-500">
          {[route.cost === null ? '' : marketGap(route.cost), route.seconds === null ? '' : shortTime(route.seconds)]
            .filter((part) => part !== '')
            .join(' · ')}
        </span>
      </td>
      <td
        className={cn(CELL, 'text-right tabular-nums', Number(route.kept) > 0 ? 'text-emerald-300' : 'text-zinc-500')}
      >
        <span className="block">{keptUsd === null ? '—' : money.format(keptUsd)}</span>
        <span className="block text-xs">{formatPercent(route.kept)}</span>
      </td>
    </tr>
  );
}

/** For the operator: every route, what it delivers and what would stay with us (ADR 0056, section 9). */
export function AllRoutes({
  quote,
  buy,
  sentUsd,
  withFee,
  onFee,
  money,
}: Readonly<{
  /** Undefined while it is asked: the card stays, or it would fold up at every change. */
  quote: DepositSwapQuoteResponse | undefined;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  withFee: boolean;
  onFee: (withFee: boolean) => void;
  money: Money;
}>): JSX.Element {
  const offered = quote && bestRoute(quote.routes);
  return (
    <Fold
      title="All routes"
      count={quote?.routes.length}
      hint="Only you see this: what each one delivers and leaves us."
    >
      <Toggle
        label="Our fee"
        options={FEES}
        value={withFee ? 'ours' : 'none'}
        onChange={(fee) => {
          onFee(fee === 'ours');
        }}
        className="w-fit"
      />
      {quote === undefined || quote.routes.length === 0 ? null : (
        <table className="w-full text-left text-sm text-zinc-200">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th scope="col" className={cn(CELL, 'font-medium')}>
                Route
              </th>
              <th scope="col" className={cn(CELL, 'text-right font-medium')}>
                User receives
              </th>
              <th scope="col" className={cn(CELL, 'text-right font-medium')}>
                We keep
              </th>
            </tr>
          </thead>
          <tbody>
            {quote.routes.map((route) => (
              <RouteRow
                key={route.provider}
                route={route}
                best={route === offered}
                buy={buy}
                sentUsd={sentUsd}
                money={money}
              />
            ))}
          </tbody>
        </table>
      )}
      {quote === undefined ? <p className="text-sm text-zinc-500">Asking…</p> : null}
      {quote?.missing.map((m) => (
        <p key={m.provider} className="text-xs text-zinc-500">
          {swapProvider(m.provider)}: {missingReason(m)}.
        </p>
      ))}
    </Fold>
  );
}
