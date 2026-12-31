'use client';

import type { DepositSwapCoinView, DepositSwapQuoteResponse, DepositSwapRouteView } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { cn, Fold, Toggle } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { swapRate } from '@/lib/agents-swap.ts';
import { api } from '@/lib/api.ts';
import {
  arrivalTime,
  bestRoute,
  leastNote,
  marketGap,
  missingLines,
  shareUsd,
  shortSummary,
  shortTime,
} from '@/lib/deposit-swap.ts';
import { formatAmount, formatPercent } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

export const DETAILS = 'divide-y divide-line text-sm';

export function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2.5">
      <dt className="text-sub">{label}</dt>
      <dd className="text-right text-ink tabular-nums">{children}</dd>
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
      className="cursor-pointer text-right hover:text-ink"
    >
      {rate === null ? '—' : `1 ${one.coin.symbol} ≈ ${formatAmount(rate)} ${other.coin.symbol}`}
      <span aria-hidden className="ml-2 text-accent">
        ⇄
      </span>
    </button>
  );
}

type Quoted = Readonly<{
  /** Base units sent. */
  amount: string;
  route: DepositSwapRouteView;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
}>;

/** The rate and the least that arrives. What we lose against the market is for the operator, among the routes. */
function QuoteRows({ route, amount, sell, buy }: Quoted): JSX.Element {
  return (
    <>
      <Row label="Rate">
        <Rate sent={{ units: amount, coin: sell }} received={{ units: route.expectedBuy, coin: buy }} />
      </Row>
      <Row label="At least">
        {formatAmount(fromBaseUnits(route.minBuy, buy.decimals))} {buy.symbol}
        <span className="block text-xs text-mute">{leastNote(route.pricedOnArrival, sell.symbol)}</span>
      </Row>
    </>
  );
}

/** On a phone, the best route: how long it takes, and a tap away the rest. */
export function QuoteSummary(quoted: Quoted): JSX.Element {
  return (
    <details className="group rounded-xl border border-line px-3 text-sm @2xl:hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-sub tabular-nums [&::-webkit-details-marker]:hidden">
        {shortSummary(quoted.route)}
        <span aria-hidden className="shrink-0 text-mute transition group-open:rotate-90">
          ›
        </span>
      </summary>
      <dl className="divide-y divide-line border-t border-line">
        <QuoteRows {...quoted} />
      </dl>
    </details>
  );
}

const NOT_QUOTED = ['Arrives in', 'Rate', 'At least'];

/** On a computer there is room for the best route in full; its lines are there before the quote too, still empty. */
export function QuotePanel({
  route,
  amount,
  ...rest
}: Omit<Quoted, 'route' | 'amount'> &
  Readonly<{ route: DepositSwapRouteView | undefined; amount: string | null }>): JSX.Element {
  return (
    <dl className={cn(DETAILS, 'hidden @2xl:block')}>
      {route === undefined || amount === null ? (
        NOT_QUOTED.map((label) => (
          <Row key={label} label={label}>
            —
          </Row>
        ))
      ) : (
        <>
          <Row label="Arrives in">{arrivalTime(route.seconds)}</Row>
          <QuoteRows route={route} amount={amount} {...rest} />
        </>
      )}
    </dl>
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
    <tr className="border-t border-line">
      <th scope="row" className={cn(CELL, 'text-left font-normal')}>
        <span className="block font-medium text-ink">{swapProvider(route.provider)}</span>
        {best ? <span className="block text-xs text-accent">Shown above</span> : null}
        {route.opens ? null : <span className="block text-xs text-mute">Price only</span>}
      </th>
      <td className={cn(CELL, 'text-right tabular-nums')}>
        <span className="block">
          {formatAmount(fromBaseUnits(route.expectedBuy, buy.decimals))} {buy.symbol}
        </span>
        <span className="block text-xs text-mute">
          {[route.cost === null ? '' : marketGap(route.cost), route.seconds === null ? '' : shortTime(route.seconds)]
            .filter((part) => part !== '')
            .join(' · ')}
        </span>
      </td>
      <td className={cn(CELL, 'text-right tabular-nums', Number(route.kept) > 0 ? 'text-gain' : 'text-mute')}>
        <span className="block">{keptUsd === null ? '—' : money.format(keptUsd)}</span>
        <span className="block text-xs">{formatPercent(route.kept)}</span>
      </td>
    </tr>
  );
}

/** The quotes with or without what we keep: how much that is, is chosen on the operator's page. */
function FeeToggle({ withFee, onFee }: Readonly<{ withFee: boolean; onFee: (withFee: boolean) => void }>): JSX.Element {
  const { data: fee } = useApiData(api.depositSwapFee, cacheKey('deposit-swap-fee'));
  const options = [
    { value: 'none', label: 'No fee' },
    { value: 'ours', label: fee ? `With our ${formatPercent(String(fee.keepBps / 100))}` : 'With our fee' },
  ] as const;
  return (
    <Toggle
      label="Our fee"
      options={options}
      value={withFee ? 'ours' : 'none'}
      onChange={(chosen) => {
        onFee(chosen === 'ours');
      }}
      className="w-fit"
    />
  );
}

/** For the operator: every route with what it delivers and leaves us, with or without our fee (ADR 0056, section 9). */
export function RoutesPanel({
  quote,
  buy,
  sentUsd,
  withFee,
  onFee,
  asking,
  money,
}: Readonly<{
  /** Undefined while it is asked: the card stays, or it would fold up at every change. */
  quote: DepositSwapQuoteResponse | undefined;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  withFee: boolean;
  onFee: (withFee: boolean) => void;
  asking: boolean;
  money: Money;
}>): JSX.Element {
  const offered = quote && bestRoute(quote.routes);
  return (
    <Fold bare title="Compare the routes">
      <FeeToggle withFee={withFee} onFee={onFee} />
      {quote === undefined || quote.routes.length === 0 ? null : (
        <table className="w-full text-left text-sm text-ink">
          <thead className="text-xs text-mute">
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
        <p className="text-sm text-mute">{asking ? 'Asking…' : 'Type how much to send to compare them.'}</p>
      ) : null}
      {missingLines(quote?.missing ?? [], swapProvider).map((line) => (
        <p key={line} className="text-xs text-mute">
          {line}
        </p>
      ))}
    </Fold>
  );
}
