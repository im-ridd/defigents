'use client';

import type { DepositSwapCoinView, DepositSwapQuoteResponse, DepositSwapRouteView } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { cn, Fold } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { swapRate } from '@/lib/agents-swap.ts';
import {
  bestRoute,
  leastNote,
  marketGap,
  marketGapUsd,
  missingLines,
  shareUsd,
  shortSummary,
  shortTime,
} from '@/lib/deposit-swap.ts';
import { formatAmount, formatPercent } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { OurFee } from './our-fee.tsx';
import { SwapProviders } from './swap-providers.tsx';

export const DETAILS = 'divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3 text-sm';

export function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-zinc-400">{label}</dt>
      <dd className="text-right text-zinc-100 tabular-nums">{children}</dd>
    </div>
  );
}

/** An address, a hash or a reference: never cut, it is there to be compared. */
export function SmallText({ value }: Readonly<{ value: string }>): JSX.Element {
  return <span className="font-mono text-xs break-all">{value}</span>;
}

type Side = Readonly<{ units: string; coin: DepositSwapCoinView }>;

/** "1 USDC ≈ 0.00065 ETH"; a tap turns it round: "1 ETH ≈ 1,538.69 USDC". */
function Rate({ sent, received }: Readonly<{ sent: Side; received: Side }>): JSX.Element {
  const [turned, setTurned] = useState(false);
  const [one, other] = turned ? [received, sent] : [sent, received];
  const rate = swapRate(one.units, one.coin.decimals, other.units, other.coin.decimals);
  return (
    <button
      type="button"
      title="Turn the rate round"
      onClick={() => {
        setTurned(!turned);
      }}
      className="cursor-pointer text-right hover:text-emerald-200"
    >
      {rate === null ? '—' : `1 ${one.coin.symbol} ≈ ${formatAmount(rate)} ${other.coin.symbol}`}
      <span aria-hidden className="ml-2 text-emerald-300">
        ⇄
      </span>
    </button>
  );
}

/** The best route: how long it takes and what it costs, and a tap away the rate and the least that arrives. */
export function QuoteSummary({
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
  return (
    <details className="group rounded-xl border border-zinc-800 px-3 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-zinc-300 tabular-nums [&::-webkit-details-marker]:hidden">
        {shortSummary(route, sentUsd, money.format)}
        <span aria-hidden className="shrink-0 text-zinc-500 transition group-open:rotate-90">
          ›
        </span>
      </summary>
      <dl className="divide-y divide-zinc-800 border-t border-zinc-800">
        <Row label="Rate">
          <Rate sent={{ units: amount, coin: sell }} received={{ units: route.expectedBuy, coin: buy }} />
        </Row>
        <Row label="At least">
          {formatAmount(fromBaseUnits(route.minBuy, buy.decimals))} {buy.symbol}
          <span className="block text-xs text-zinc-500">{leastNote(route.pricedOnArrival, sell.symbol)}</span>
        </Row>
        <Row label="Vs market price">
          {route.cost === null ? 'Unknown' : (marketGapUsd(route.cost, sentUsd, money.format) ?? marketGap(route.cost))}
          {route.cost === null ? null : (
            <span className="block text-xs text-zinc-500">{marketGap(route.cost)}, all costs in</span>
          )}
        </Row>
      </dl>
    </details>
  );
}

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

/** For the operator: our fee, the providers, and every route with what it delivers and leaves us (ADR 0056, section 9). */
export function OperatorPanel({
  quote,
  buy,
  sentUsd,
  withFee,
  onFee,
  onChosen,
  asking,
  money,
}: Readonly<{
  /** Undefined while it is asked: the card stays, or it would fold up at every change. */
  quote: DepositSwapQuoteResponse | undefined;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  withFee: boolean;
  onFee: (withFee: boolean) => void;
  /** What we keep, or who is asked, changed: the quotes are to be asked again. */
  onChosen: () => void;
  asking: boolean;
  money: Money;
}>): JSX.Element {
  const offered = quote && bestRoute(quote.routes);
  return (
    <Fold title="Operator" hint="Only you see this: our fee, the providers and every route.">
      <OurFee withFee={withFee} onFee={onFee} onChosen={onChosen} />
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
      {quote === undefined ? (
        <p className="text-sm text-zinc-500">{asking ? 'Asking…' : 'Type how much to send to compare them.'}</p>
      ) : null}
      {missingLines(quote?.missing ?? [], swapProvider).map((line) => (
        <p key={line} className="text-xs text-zinc-500">
          {line}
        </p>
      ))}
      <SwapProviders onChosen={onChosen} />
    </Fold>
  );
}
