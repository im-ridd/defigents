'use client';

import type { PointsPlanLook, PointsPlanResponse } from '@defigents/api-contract';
import { useCallback, type JSX, type ReactNode } from 'react';
import { cn, Empty, Fold, Folds, Section, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { fundingEventLook } from '@/lib/funding.ts';
import { venueName } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { costPerThousand, pairCost, pointsPlanOf, roundsShort, volumeLeft } from '@/lib/points-plans.ts';
import { percent } from '@/lib/ratios.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { FigureRow } from './back-page.tsx';
import { BotLog } from './bot-log.tsx';
import { CapitalChart, OpenPairs, StopPaper, VenueTable } from './funding-parts.tsx';
import { Result } from './parts.tsx';
import { TrialPage } from './trial-parts.tsx';

const POLL_MS = 20_000;

function costHint(plan: PointsPlanResponse): string {
  const each = costPerThousand(plan);
  const most = `of ${formatPrice(plan.maxCost)} at most`;
  if (each === null) return most;
  if (each <= 0) return `${most}: it is ${formatUsd(String(-Number(plan.spent)))} ahead`;
  return `${most}, ${formatUsd(String(each))} per $1,000 traded`;
}

function roundHint({ nextRoundAt, status }: PointsPlanResponse): string {
  if (nextRoundAt !== null) return `next on ${formatDateTime(nextRoundAt)}`;
  return status === 'stopped' ? 'over' : 'the last one';
}

/** The campaigns share a row, however many; two in a row on phones, the first one wider when they are odd. */
const VOLUMES =
  'grid grid-cols-2 gap-x-4 gap-y-6 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none max-sm:[&>:first-child:nth-last-child(odd)]:col-span-2';

function Figures({ plan }: Readonly<{ plan: PointsPlanResponse }>): JSX.Element {
  const cost = String(Math.max(0, Number(plan.spent)));
  const used = String(Number(plan.capital) - Number(plan.aside));
  return (
    <div className="space-y-6">
      <div className={VOLUMES}>
        {plan.campaigns.map((campaign) => (
          <Stat
            key={campaign.venue}
            bare
            label={`Volume on ${venueName(campaign.venue)}`}
            value={formatUsd(campaign.done)}
            hint={volumeLeft(plan, campaign)}
          />
        ))}
      </div>
      <FigureRow>
        <Stat
          bare
          label={plan.status === 'stopped' ? 'Cost' : 'Cost so far'}
          value={formatUsd(cost)}
          hint={costHint(plan)}
        />
        <Stat
          bare
          label="Money used"
          value={formatUsd(used)}
          hint={`of ${formatPrice(plan.capital)}, at ${String(plan.leverage)}x leverage`}
        />
        <Stat bare label="Round" value={`${String(plan.round)} of ${String(plan.rounds)}`} hint={roundHint(plan)} />
        <Stat bare label="Skipped rounds" value={String(plan.past.skipped)} hint={roundsShort(plan)} />
      </FigureRow>
    </div>
  );
}

function CostLine({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-sub">{label}</dt>
      <dd className="shrink-0 tabular-nums">{children}</dd>
    </div>
  );
}

/** What was paid, in red, and what came back, in green: together they make the cost so far. */
function CostCard({ plan }: Readonly<{ plan: PointsPlanResponse }>): JSX.Element {
  const { fees, transfers, closing, funding, prices } = plan.cost;
  const paid = (amount: string): JSX.Element => <Result value={String(-Number(amount))} />;
  return (
    <Section title="What makes the cost" hint="Closing the open pairs now is already counted.">
      <dl className="divide-y divide-line text-sm">
        <CostLine label="Fees paid">{paid(fees)}</CostLine>
        {Number(transfers) === 0 ? null : (
          <CostLine label="Moving margin between exchanges">{paid(transfers)}</CostLine>
        )}
        <CostLine label="Prices, the two sides together">
          <Result value={prices} />
        </CostLine>
        <CostLine label="Funding, received minus paid">
          <Result value={funding} />
        </CostLine>
        <CostLine label="Closing the open pairs now">{paid(closing)}</CostLine>
        <CostLine label="In all">
          <span className="font-semibold">{paid(plan.spent)}</span>
        </CostLine>
      </dl>
    </Section>
  );
}

function LastLook({ look, shared }: Readonly<{ look: PointsPlanLook | null; shared: boolean }>): JSX.Element {
  if (look === null) return <p className="text-sm text-mute">It has not looked for pairs yet.</p>;
  const most = `${formatUsd(look.allowed)} allowed for each pair until the next round`;
  const about = `${formatDateTime(look.at)}, with up to ${most}${shared ? ', twice as much between two campaigns' : ''}.`;
  return (
    <>
      <p className="text-xs text-mute">{about}</p>
      {look.pairs.length === 0 ? <Empty>No pair to choose from.</Empty> : null}
      <ul className="divide-y divide-line text-xs tabular-nums">
        {look.pairs.map((pair) => (
          <li
            key={`${pair.coin} ${pair.short} ${pair.long}`}
            className="flex items-baseline justify-between gap-3 py-1.5"
          >
            <span className="min-w-0 text-sub">
              <span className="font-semibold text-ink">{pair.coin}</span> short {venueName(pair.short)}, long{' '}
              {venueName(pair.long)} <span className="text-mute">for {percent(pair.spread)} a year</span>
            </span>
            <span className={cn('shrink-0', pair.fits ? 'text-gain' : 'text-mute')}>
              {pair.chosen ? 'Chosen · ' : ''}
              {pairCost(pair)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Details({ plan, onChanged }: Readonly<{ plan: PointsPlanResponse; onChanged: () => void }>): JSX.Element {
  return (
    <>
      <OpenPairs
        positions={plan.positions}
        description={`About ${formatUsd(plan.leg)} a side, held until the next round opens its own.`}
      />
      <CostCard plan={plan} />
      <Folds>
        <Fold bare title="The last look for pairs" hint="What it chose, and where the other coins cost the least.">
          <LastLook look={plan.look} shared={plan.campaigns.length > 1} />
        </Fold>
        <Fold bare title="By exchange" hint="Where the money is, its margin and what it traded.">
          <VenueTable accounts={plan.accounts} />
        </Fold>
        <Fold bare title="What it did">
          <BotLog events={plan.events} look={fundingEventLook} />
        </Fold>
      </Folds>
      {plan.status === 'running' ? (
        <StopPaper label="Stop this plan" onStop={() => api.stopPointsPlan(plan.id)} onStopped={onChanged} />
      ) : null}
    </>
  );
}

/**
 * A paper points plan (Agents 6, ADR 0047): volume for one or more points campaigns, made every few days
 * with opposite positions on two venues, for as little as it takes and up to a maximum cost.
 */
export function PointsPlanPage({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.pointsPlan(id), [id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('points-plan', id));
  usePoll(reload, POLL_MS, data?.status !== 'stopped');
  return (
    <TrialPage
      figures={data === undefined ? null : <Figures plan={data} />}
      trial={data === undefined ? undefined : pointsPlanOf(data)}
      failure={error === undefined ? null : errorMessage(error)}
      details={
        data === undefined ? null : (
          <Details
            plan={data}
            onChanged={() => {
              reload().catch(() => undefined);
            }}
          />
        )
      }
    >
      {data === undefined ? null : <CapitalChart curve={data.curve} equity={data.equity} />}
    </TrialPage>
  );
}
