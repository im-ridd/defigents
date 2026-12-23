'use client';

import type {
  FundingAccountView,
  FundingCandidateView,
  FundingObjective,
  FundingPositionView,
  FundingTrialResponse,
  FundingTrialStatus,
  FundingTrialSummary,
  OperatorFundingTrialsResponse,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX, type ReactNode, type SubmitEvent } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, Card, cn, Field, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatAmount, formatDate, formatPrice, formatUsd } from '@/lib/format.ts';
import { fundingEventLook, OBJECTIVES, pointsCost, SUGGESTED_VENUES, trialDays, yearlyResult } from '@/lib/funding.ts';
import { venueName } from '@/lib/market.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { signedPercent } from '@/lib/pnl.ts';
import { percent } from '@/lib/ratios.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotLog } from './bot-log.tsx';
import { Choices } from './choices.tsx';
import { Result, signedUsd } from './parts.tsx';
import { LimitOrders } from './limit-orders.tsx';
import { useAction } from './use-action.ts';

const POLL_MS = 20_000;

const STATUS: Readonly<Record<FundingTrialStatus, { label: string; tone: 'good' | 'warn' | 'neutral' }>> = {
  running: { label: 'Running', tone: 'good' },
  stopping: { label: 'Stopping', tone: 'warn' },
  stopped: { label: 'Stopped', tone: 'neutral' },
};

function VenueChoice({
  venues,
  chosen,
  onChange,
}: Readonly<{
  venues: OperatorFundingTrialsResponse['venues'];
  chosen: readonly string[];
  onChange: (venues: string[]) => void;
}>): JSX.Element {
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="font-medium text-zinc-200">Venues</legend>
      <div className="grid grid-cols-2 gap-2">
        {venues.map(({ id, points }) => {
          const checked = chosen.includes(id);
          return (
            <label
              key={id}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-xl border bg-zinc-900/60 p-3',
                checked ? 'border-emerald-400' : 'border-zinc-700',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                className="size-4 shrink-0 accent-emerald-500"
                onChange={() => {
                  onChange(checked ? chosen.filter((v) => v !== id) : [...chosen, id]);
                }}
              />
              <span className="min-w-0">
                <span className="block font-medium text-zinc-100">{venueName(id)}</span>
                <span className="block text-xs text-zinc-500">{points ? 'Gives points' : 'No points'}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-zinc-500">
        The capital is split in equal parts: money on a venue is margin only there.
      </p>
    </fieldset>
  );
}

function StartTrial({
  data,
  onStarted,
}: Readonly<{ data: OperatorFundingTrialsResponse; onStarted: (id: string) => void }>): JSX.Element {
  const [objective, setObjective] = useState<FundingObjective>('income');
  const [capital, setCapital] = useState('1000');
  const [venues, setVenues] = useState<readonly string[]>(SUGGESTED_VENUES.income);
  const { busy, failure, act } = useAction();
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    act(async () => {
      const trial = await api.startFundingTrial({ objective, capital: capital.trim(), venues: [...venues] });
      onStarted(trial.id);
    });
  };
  const { min, max } = data.capital;
  return (
    <form onSubmit={submit} className="space-y-4">
      <Choices
        label="Objective"
        options={(['income', 'points'] as const).map((value) => ({ value, label: OBJECTIVES[value].label }))}
        value={objective}
        note={OBJECTIVES[objective].note}
        onChange={(next) => {
          setObjective(next);
          setVenues(SUGGESTED_VENUES[next]);
        }}
      />
      <Field
        label="Capital (USDC)"
        inputMode="decimal"
        autoComplete="off"
        value={capital}
        hint={`From ${formatAmount(String(min))} to ${formatAmount(String(max))}, simulated.`}
        onChange={(event) => {
          setCapital(event.target.value);
        }}
      />
      <VenueChoice venues={data.venues} chosen={venues} onChange={setVenues} />
      {data.available ? null : <Alert tone="warning">The worker is not reachable: trials cannot run here.</Alert>}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={!data.available || venues.length < 2}>
        Start in paper
      </Button>
    </form>
  );
}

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

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>): JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-zinc-100">{title}</h3>
      {children}
    </section>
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

function Detail({ trial }: Readonly<{ trial: FundingTrialResponse }>): JSX.Element {
  const points = trial.curve.map((p) => ({ ts: p.at, value: p.equity }));
  return (
    <>
      {points.length > 1 ? <ValueChart points={points} busy={false} /> : null}
      <Section title={`Open pairs (${String(trial.positions.length)})`}>
        {trial.positions.length === 0 ? (
          <p className="text-sm text-zinc-500">None now. The pairs are reviewed once a day, after midnight UTC.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {trial.positions.map((p) => (
              <PairCard key={p.id} position={p} />
            ))}
          </ul>
        )}
      </Section>
      <Section title="By venue">
        <VenueTable accounts={trial.accounts} />
      </Section>
      <Section title="Best pairs at the last review, a year after fees">
        <Candidates list={trial.candidates} />
      </Section>
      <Section title="Log">
        <BotLog events={trial.events} look={fundingEventLook} />
      </Section>
    </>
  );
}

function LoadedDetail({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.fundingTrial(id), [id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('funding-trial', id));
  usePoll(reload, POLL_MS, true);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  return data ? <Detail trial={data} /> : <p className="text-sm text-zinc-500">Loading…</p>;
}

function sinceText(trial: FundingTrialSummary): string {
  if (trial.steppedAt === null) return 'The first step is on its way: it takes a few minutes';
  const days = Math.floor(trialDays(trial));
  const ran = days === 1 ? '1 day' : `${String(days)} days`;
  return trial.status === 'stopped'
    ? `${formatDate(trial.createdAt)} → ${formatDate(trial.stoppedAt ?? trial.steppedAt)}`
    : `Since ${formatDate(trial.createdAt)} (${ran}) · last step ${formatAgo(trial.steppedAt)}`;
}

function TrialCard({
  trial,
  open,
  onToggle,
  onChanged,
}: Readonly<{
  trial: FundingTrialSummary;
  open: boolean;
  onToggle: () => void;
  onChanged: () => void;
}>): JSX.Element {
  const status = STATUS[trial.status];
  return (
    <li className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-100">
            {OBJECTIVES[trial.objective].label} · {formatAmount(trial.capital)} USDC <Badge>Paper</Badge>
            <Badge tone={status.tone}>{status.label}</Badge>
          </p>
          <p className="mt-0.5 text-xs text-zinc-500">{trial.venues.map(venueName).join(', ')}</p>
          <p className="text-xs text-zinc-500 tabular-nums">
            {sinceText(trial)} · {trial.open} open, {trial.closed} closed
          </p>
        </div>
        <Button variant="secondary" className="shrink-0 px-3 py-1.5 text-xs" onClick={onToggle}>
          {open ? 'Hide' : 'Details'}
        </Button>
      </div>
      <Figures trial={trial} />
      {open ? <LoadedDetail id={trial.id} /> : null}
      {open && trial.status === 'running' ? <StopTrial trial={trial} onStopped={onChanged} /> : null}
    </li>
  );
}

/**
 * Funding between venues (Agents 5-1, ADR 0045): two opposite legs on two venues, on their real
 * prices and books with simulated money, for income or to make airdrop points at the least cost.
 */
export function FundingPanel(): JSX.Element {
  const { data, error, reload } = useApiData(api.fundingTrials);
  usePoll(reload, POLL_MS, true);
  const [starting, setStarting] = useState(false);
  /** The trial shown whole; until one is picked, the newest. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const changed = (): void => {
    reload().catch(() => undefined);
  };
  if (error !== undefined && !data) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const shown = picked === undefined ? data.trials[0]?.id : picked;
  return (
    <div className="space-y-4">
      <Card
        title="Funding between venues"
        description="Short a coin where longs pay the most and long the same amount where they pay the least: the price cancels out and the difference in funding stays. Simulated money, on the venues’ real prices and order books."
      >
        <Button
          onClick={() => {
            setStarting(true);
          }}
        >
          New trial
        </Button>
      </Card>
      <ul className="space-y-4">
        {data.trials.map((trial) => (
          <TrialCard
            key={trial.id}
            trial={trial}
            open={shown === trial.id}
            onToggle={() => {
              setPicked(shown === trial.id ? null : trial.id);
            }}
            onChanged={changed}
          />
        ))}
      </ul>
      {data.trials.length === 0 ? null : <LimitOrders />}
      <Sheet
        open={starting}
        title="New funding trial"
        onClose={() => {
          setStarting(false);
        }}
      >
        <StartTrial
          data={data}
          onStarted={(id) => {
            setStarting(false);
            setPicked(id);
            changed();
          }}
        />
      </Sheet>
    </div>
  );
}
