'use client';

import type {
  FundingAccountView,
  FundingCandidateView,
  FundingPositionView,
  FundingTrialResponse,
  FundingTrialSummary,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, Card, cn, Fold, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatPrice, formatUsd } from '@/lib/format.ts';
import { fundingEventLook, pointsCost, yearlyResult } from '@/lib/funding.ts';
import { venueName } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { fundingTrialOf } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotLog } from './bot-log.tsx';
import { Result, signedUsd } from './parts.tsx';
import { TrialPage } from './trial-parts.tsx';
import { useAction } from './use-action.ts';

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
      <Stat label="Points volume" value={formatUsd(trial.pointsVolume, true)} hint={pointsText(trial)} />
    </div>
  );
}

function PairCard({ position }: Readonly<{ position: FundingPositionView }>): JSX.Element {
  const { short, long } = position;
  return (
    <li className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold text-zinc-100">
          {position.coin} <span className="font-normal text-zinc-500">{formatUsd(position.value)} a side</span>
        </span>
        <Result value={position.net} className="font-semibold" />
      </p>
      <p className="mt-1 text-xs text-zinc-300 tabular-nums">
        <span className="text-rose-300">Short</span> {venueName(short.venue)} {formatPrice(short.mark)} ·{' '}
        <span className="text-emerald-300">Long</span> {venueName(long.venue)} {formatPrice(long.mark)}
      </p>
      <p className="mt-1 text-xs text-zinc-500 tabular-nums">
        Funding {signedUsd(Number(position.funding))} · prices {signedUsd(Number(position.price))} · fees{' '}
        {formatUsd(position.fees)}
      </p>
      <p className="text-xs text-zinc-500 tabular-nums">
        Opened {formatAgo(position.openedAt)} for {percent(position.spread)} a year · prices {percent(position.gap)}{' '}
        apart
      </p>
    </li>
  );
}

const CELL = 'py-1.5 pr-3 last:pr-0';

function VenueTable({ accounts }: Readonly<{ accounts: readonly FundingAccountView[] }>): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs whitespace-nowrap tabular-nums">
        <thead className="text-zinc-500">
          <tr>
            {['Venue', 'Money', 'Margin', 'Funding', 'Fees', 'Traded', 'Position-hours'].map((name) => (
              <th key={name} className={cn(CELL, 'font-medium')}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-zinc-200">
          {accounts.map((a) => (
            <tr key={a.venue} className="border-t border-zinc-800">
              <td className={CELL}>
                {venueName(a.venue)} {a.points ? <Badge>Points</Badge> : null}
              </td>
              <td className={CELL}>{formatUsd(a.equity)}</td>
              <td className={CELL}>{percent(a.margin)}</td>
              <td className={CELL}>
                <Result value={a.funding} />
              </td>
              <td className={CELL}>{formatUsd(a.fees)}</td>
              <td className={CELL}>{formatUsd(a.volume, true)}</td>
              <td className={CELL}>{formatUsd(a.positionHours, true)}</td>
            </tr>
          ))}
        </tbody>
      </table>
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

function StopTrial({ trial, onStopped }: Readonly<{ trial: FundingTrialSummary; onStopped: () => void }>): JSX.Element {
  const [asking, setAsking] = useState(false);
  const { busy, failure, act } = useAction(() => {
    setAsking(false);
    onStopped();
  });
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setAsking(true);
        }}
      >
        Stop this trial
      </Button>
      <Sheet
        open={asking}
        title="Stop this trial"
        onClose={() => {
          setAsking(false);
        }}
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-300">
            It stops for good. Its open pairs close at the prices of the venues’ order books, in simulation.
          </p>
          {failure === null ? null : <Alert tone="error">{failure}</Alert>}
          <Button
            variant="danger"
            className="w-full"
            busy={busy}
            onClick={() => {
              act(() => api.stopFundingTrial(trial.id));
            }}
          >
            Stop this trial
          </Button>
        </div>
      </Sheet>
    </>
  );
}

function Detail({ trial, onChanged }: Readonly<{ trial: FundingTrialResponse; onChanged: () => void }>): JSX.Element {
  const points = trial.curve.map((p) => ({ ts: p.at, value: p.equity }));
  return (
    <>
      <Figures trial={trial} />
      {points.length > 1 ? (
        <Card title="Capital" description={`${formatUsd(trial.equity)} now, hour by hour.`}>
          <ValueChart points={points} busy={false} />
        </Card>
      ) : null}
      <Card
        title={`Open pairs (${String(trial.positions.length)})`}
        description="Reviewed once a day, after midnight UTC."
      >
        {trial.positions.length === 0 ? (
          <p className="text-sm text-zinc-500">None now.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {trial.positions.map((p) => (
              <PairCard key={p.id} position={p} />
            ))}
          </ul>
        )}
      </Card>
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
      {trial.status === 'running' ? <StopTrial trial={trial} onStopped={onChanged} /> : null}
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
      about="Short a coin where longs pay the most and long the same amount where they pay the least: the price cancels out and the difference in funding stays."
      failure={error === undefined ? null : errorMessage(error)}
    >
      {data === undefined ? null : (
        <Detail
          trial={data}
          onChanged={() => {
            reload().catch(() => undefined);
          }}
        />
      )}
    </TrialPage>
  );
}
