'use client';

import type { FundingCandidateView, FundingTrialResponse, FundingTrialSummary } from '@defigents/api-contract';
import { useCallback, type JSX } from 'react';
import { Fold, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatUsd } from '@/lib/format.ts';
import { fundingEventLook, pointsCost, yearlyResult } from '@/lib/funding.ts';
import { venueName } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { fundingTrialOf } from '@/lib/funding-trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotLog } from './bot-log.tsx';
import { CapitalChart, OpenPairs, StopPaper, VenueTable } from './funding-parts.tsx';
import { Result } from './parts.tsx';
import { TrialPage } from './trial-parts.tsx';

const POLL_MS = 20_000;

/** What the points cost, for whoever farms them. */
function pointsText(trial: FundingTrialSummary): string {
  const cost = pointsCost(trial);
  if (cost === null) return 'no volume yet';
  const each = formatUsd(String(Math.abs(cost)));
  return cost > 0 ? `${each} lost per $100k traded` : `${each} earned per $100k traded`;
}

function Figures({ trial }: Readonly<{ trial: FundingTrialSummary }>): JSX.Element {
  const yearly = yearlyResult(trial);
  const costs = Number(trial.fees) + Number(trial.transferCosts);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat
        label="Result"
        value={<Result value={trial.result} />}
        hint={yearly === null ? 'Yearly rate after 3 days' : `${signedPercent(yearly)} a year`}
      />
      <Stat label="Funding" value={<Result value={trial.funding} />} hint="received minus paid" />
      <Stat label="Costs" value={formatUsd(String(costs))} hint="fees and transfers" />
      {trial.objective === 'points' ? (
        <Stat label="Points volume" value={formatUsd(trial.pointsVolume, true)} hint={pointsText(trial)} />
      ) : (
        <Stat label="Pairs open" value={String(trial.open)} hint={`${String(trial.closed)} closed so far`} />
      )}
    </div>
  );
}

function Candidates({ list }: Readonly<{ list: readonly FundingCandidateView[] }>): JSX.Element {
  if (list.length === 0) return <p className="text-sm text-zinc-500">No pair was worth its costs.</p>;
  return (
    <ul className="divide-y divide-zinc-800 text-xs tabular-nums">
      {list.map((c) => (
        <li key={`${c.coin}-${c.short}-${c.long}`} className="flex items-baseline justify-between gap-3 py-1.5">
          <span className="min-w-0 text-zinc-400">
            <span className="font-semibold text-zinc-100">{c.coin}</span> short {venueName(c.short)}, long{' '}
            {venueName(c.long)}
          </span>
          <span className="shrink-0 text-zinc-200">
            {percent(c.net)} <span className="text-zinc-500">of {percent(c.spread)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What it made, once it has opened a pair. */
function Progress({ trial }: Readonly<{ trial: FundingTrialResponse }>): JSX.Element | null {
  if (trial.open + trial.closed === 0) return null;
  return (
    <>
      <Figures trial={trial} />
      <CapitalChart curve={trial.curve} equity={trial.equity} />
    </>
  );
}

function Details({ trial, onChanged }: Readonly<{ trial: FundingTrialResponse; onChanged: () => void }>): JSX.Element {
  return (
    <>
      <OpenPairs positions={trial.positions} description="Reviewed once a day, after midnight UTC." />
      <Fold title="By exchange" hint="Where the money is, its margin and what it traded.">
        <VenueTable accounts={trial.accounts} />
      </Fold>
      <Fold
        title="Best pairs at the last review"
        hint="A year of funding after costs, before looking at the order books."
      >
        <Candidates list={trial.candidates} />
      </Fold>
      <Fold title="What it did">
        <BotLog events={trial.events} look={fundingEventLook} />
      </Fold>
      {trial.status === 'running' ? (
        <StopPaper label="Stop this trial" onStop={() => api.stopFundingTrial(trial.id)} onStopped={onChanged} />
      ) : null}
    </>
  );
}

/**
 * A paper trial of the funding between venues (Agents 5-1, ADR 0045): two opposite legs on two
 * venues, on their real prices and books with simulated money, for income or to make airdrop points
 * at the least cost.
 */
export function FundingTrialPage({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.fundingTrial(id), [id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('funding-trial', id));
  usePoll(reload, POLL_MS, data?.status !== 'stopped');
  return (
    <TrialPage
      trial={data === undefined ? undefined : fundingTrialOf(data)}
      failure={error === undefined ? null : errorMessage(error)}
      details={
        data === undefined ? null : (
          <Details
            trial={data}
            onChanged={() => {
              reload().catch(() => undefined);
            }}
          />
        )
      }
    >
      {data === undefined ? null : <Progress trial={data} />}
    </TrialPage>
  );
}
