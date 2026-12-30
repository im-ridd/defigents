'use client';

import type { OperatorFundingOrdersResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { cn, Section, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatUsd } from '@/lib/format.ts';
import { venueName } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { ordersTrial } from '@/lib/funding-trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { FigureRow } from './back-page.tsx';
import { TrialPage } from './trial-parts.tsx';

/** A new round of orders is simulated every half hour. */
const POLL_MS = 300_000;

type Summary = NonNullable<OperatorFundingOrdersResponse['summary']>;

const CELL = 'py-1.5 pr-3 last:pr-0';

function Venues({ venues }: Readonly<{ venues: Summary['venues'] }>): JSX.Element {
  return (
    <table className="w-full text-left text-xs tabular-nums">
      <thead className="text-mute">
        <tr>
          {['Venue', 'Orders', 'Filled', 'Half within'].map((name) => (
            <th key={name} className={cn(CELL, 'font-medium')}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="text-ink">
        {venues.map((v) => (
          <tr key={v.venue} className="border-t border-line">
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

function Figures({ summary, notional }: Readonly<{ summary: Summary; notional: string }>): JSX.Element {
  const cost = (fraction: number): string => formatUsd(String(fraction * Number(notional)));
  return (
    <FigureRow>
      <Stat bare label="At the market" value={cost(summary.marketCost)} hint="to open a pair, fees included" />
      <Stat bare label="With limit orders" value={cost(summary.limitCost)} hint="to open the same pair" />
      <Stat
        bare
        label="Both sides filled"
        value={percent(summary.both / summary.probes)}
        hint={`of ${String(summary.probes)} pairs tried`}
      />
      <Stat bare label="Would add" value={signedPercent(summary.yearlyGain * 100)} hint="a year on the capital" />
    </FigureRow>
  );
}

function Measured({ summary, unknown }: Readonly<{ summary: Summary; unknown: number }>): JSX.Element {
  const { probes, one, none } = summary;
  return (
    <div className="space-y-4">
      <p className="text-xs text-mute">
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
  return (
    <TrialPage
      figures={data?.summary ? <Figures summary={data.summary} notional={data.notional} /> : null}
      trial={data === undefined ? undefined : ordersTrial(data)}
      failure={error === undefined ? null : errorMessage(error)}
    >
      {data?.summary ? (
        <Section title={`Last ${String(data.days)} days`}>
          <Measured summary={data.summary} unknown={data.unknown} />
        </Section>
      ) : null}
    </TrialPage>
  );
}
