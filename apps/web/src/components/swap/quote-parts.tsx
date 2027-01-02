'use client';

import type { DepositSwapCoinView, DepositSwapRouteView } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { cn } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { swapRate } from '@/lib/agents-swap.ts';
import { arrivalTime, feeOf, leastNote, shortSummary } from '@/lib/deposit-swap.ts';
import { formatAmount, formatPercent } from '@/lib/format.ts';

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

/** What we take, while we take something: it is out of every amount shown already. */
export function FeeRow({ route, amount, sell }: Omit<Quoted, 'buy'>): JSX.Element | null {
  const fee = feeOf(route, amount);
  if (fee === null) return null;
  return (
    <Row label="Our fee">
      {formatPercent(route.kept)}
      <span className="block text-xs text-mute">
        {formatAmount(fromBaseUnits(fee, sell.decimals))} {sell.symbol}, already counted
      </span>
    </Row>
  );
}

/** What the swap does not use of the coin sent: on top of what arrives, and only on some routes. */
export function ComesBackRow({ route, sell }: Omit<Quoted, 'buy' | 'amount'>): JSX.Element | null {
  if (route.comesBack === null) return null;
  return (
    <Row label="Comes back to you">
      about {formatAmount(fromBaseUnits(route.comesBack, sell.decimals))} {sell.symbol}
      <span className="block text-xs text-mute">gas that is not used, to the refund address</span>
    </Row>
  );
}

/** The rate and the least that arrives. What we lose against the market is on the operator's page, among the routes. */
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
      <FeeRow route={route} amount={amount} sell={sell} />
      <ComesBackRow route={route} sell={sell} />
      {route.accountCost === null ? null : (
        <Row label={`Opens a ${buy.symbol} account`}>
          {formatAmount(fromBaseUnits(route.accountCost, buy.decimals))} {buy.symbol}
          <span className="block text-xs text-mute">first time at this address, already counted</span>
        </Row>
      )}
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
