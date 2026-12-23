'use client';

import type { OperatorFundingOrdersResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Card, cn, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { venueName } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { ordersTrial } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { TrialPage } from './trial-parts.tsx';

/** A new round of orders is simulated every half hour. */
const POLL_MS = 300_000;

type Summary = NonNullable<OperatorFundingOrdersResponse['summary']>;

const CELL = 'py-1.5 pr-3 last:pr-0';

function Venues({ venues }: Readonly<{ venues: Summary['venues'] }>): JSX.Element {
  return (
    <table className="w-full text-left text-xs tabular-nums">
      <thead className="text-zinc-500">
        <tr>
          {['Venue', 'Orders', 'Filled', 'Half within'].map((name) => (
            <th key={name} className={cn(CELL, 'font-medium')}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="text-zinc-200">
        {venues.map((v) => (
          <tr key={v.venue} className="border-t border-zinc-800">
            <td className={CELL}>{venueName(v.venue)}</td>
            <td className={CELL}>{v.orders}</td>
            <td className={CELL}>{percent(v.filled / v.orders)}</td>
            <td className={CELL}>{v.medianMinutes === null ? '—' : `${String(Math.ceil(v.medianMinutes))} min`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Measured({
  summary,
  notional,
  unknown,
}: Readonly<{ summary: Summary; notional: string; unknown: number }>): JSX.Element {
  const { probes, both, one, none } = summary;
  const cost = (fraction: number): string => formatUsd(String(fraction * Number(notional)));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="At the market" value={cost(summary.marketCost)} hint="to open a pair, fees included" />
        <Stat label="With limit orders" value={cost(summary.limitCost)} hint="to open the same pair" />
        <Stat label="Both sides filled" value={percent(both / probes)} hint={`of ${String(probes)} pairs tried`} />
        <Stat label="Would add" value={signedPercent(summary.yearlyGain * 100)} hint="a year on the capital" />
      </div>
      <p className="text-xs text-zinc-500">
        One side filled and the other was taken at the market in {percent(one / probes)} of the pairs, at the price of
        that moment. No side filled in {percent(none / probes)}, which went in at the market.
        {unknown === 0 ? null : ` ${String(unknown)} more pairs are left out: a venue no longer gave their trades.`}
      </p>
      <Venues venues={summary.venues} />
    </div>
  );
}

/** Would limit orders fill on the trials' pairs, and what would they save (Agents 5-2, ADR 0045)? */
export function LimitOrdersPage(): JSX.Element {
  const { data, error, reload } = useApiData(api.fundingOrders, cacheKey('funding-orders'));
  usePoll(reload, POLL_MS, true);
  const how =
    data === undefined
      ? undefined
      : `The funding trials trade at the market. Every half hour their pairs are also tried with limit orders of ${formatAmount(data.notional)} USDC a side at the best price, for up to ${String(data.waitMinutes)} minutes; once one side fills, the other has ${String(data.hedgeMinutes)} more. The exchanges’ real trades tell what fills.`;
  return (
    <TrialPage
      trial={data === undefined ? undefined : ordersTrial(data)}
      about={how}
      failure={error === undefined ? null : errorMessage(error)}
    >
      {data?.summary ? (
        <Card title={`Last ${String(data.days)} days`}>
          <Measured summary={data.summary} notional={data.notional} unknown={data.unknown} />
        </Card>
      ) : null}
    </TrialPage>
  );
}
