'use client';

import type {
  BacktestMetrics,
  BacktestPhaseMetrics,
  BacktestRunStatus,
  BacktestRunSummary,
  BacktestSegment,
  BacktestStrategy,
  MarketPhase,
} from '@defigents/api-contract';
import { useCallback, useEffect, useState, type JSX, type SubmitEvent } from 'react';
import { SELECT } from '@/components/agents/parts.tsx';
import { Alert, Badge, Button, Card, Field, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** While a run is going, the list reads again this often. */
const RUNNING_POLL_MS = 5_000;

const STATUS: Readonly<Record<BacktestRunStatus, { label: string; tone: 'good' | 'warn' | 'bad' }>> = {
  running: { label: 'Running', tone: 'warn' },
  done: { label: 'Done', tone: 'good' },
  failed: { label: 'Failed', tone: 'bad' },
};

const PHASE_LABEL: Readonly<Record<MarketPhase, string>> = {
  bull: 'Bull',
  range: 'Range',
  bear: 'Bear',
  unknown: 'Unknown (before 200 days)',
};

const percentFormat = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 });
const ratioFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

const percent = (value: number | null): string => (value === null ? '—' : percentFormat.format(value));
const ratio = (value: number | null): string => (value === null ? '—' : ratioFormat.format(value));
const isoDay = (time: number): string => new Date(time).toISOString().slice(0, 10);

export function Select({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={SELECT}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export const strategyKey = (s: BacktestStrategy): string => `${s.id}@${String(s.version)}`;

interface Draft {
  readonly strategy: string;
  readonly market: string;
  readonly budget: string;
  readonly risk: string;
  readonly sides: string;
  readonly from: string;
  readonly to: string;
  readonly verifyFrom: string;
}

function draftFor(strategy: BacktestStrategy): Draft {
  return {
    strategy: strategyKey(strategy),
    market: strategy.markets[0] ?? '',
    budget: '1000',
    risk: strategy.risk,
    sides: strategy.defaultSides,
    from: '2020-01-01',
    to: isoDay(Date.now()),
    verifyFrom: '',
  };
}

function LaunchForm({
  strategies,
  available,
  onLaunched,
}: Readonly<{ strategies: readonly BacktestStrategy[]; available: boolean; onLaunched: () => void }>): JSX.Element {
  const [first] = strategies;
  const [draft, setDraft] = useState<Draft | null>(first ? draftFor(first) : null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (draft === null) return <p className="text-sm text-zinc-500">The catalog has no strategy yet.</p>;
  const strategy = strategies.find((s) => strategyKey(s) === draft.strategy) ?? first;
  if (strategy === undefined) return <p className="text-sm text-zinc-500">The catalog has no strategy yet.</p>;
  const set = (field: keyof Draft) => (value: string) => {
    setDraft({ ...draft, [field]: value });
  };
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    api
      .launchBacktest({
        strategy: strategy.id,
        version: strategy.version,
        market: draft.market,
        budget: draft.budget,
        risk: draft.risk as BacktestStrategy['risk'],
        sides: draft.sides as BacktestStrategy['defaultSides'],
        from: draft.from,
        to: draft.to,
        verifyFrom: draft.verifyFrom === '' ? undefined : draft.verifyFrom,
      })
      .then(onLaunched)
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-zinc-400">{strategy.summary}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Select
          label="Strategy"
          value={draft.strategy}
          options={strategies.map((s) => ({ value: strategyKey(s), label: `${s.name} v${String(s.version)}` }))}
          onChange={(value) => {
            const next = strategies.find((s) => strategyKey(s) === value);
            if (next) setDraft({ ...draftFor(next), from: draft.from, to: draft.to });
          }}
        />
        <Select
          label="Market"
          value={draft.market}
          options={strategy.markets.map((m) => ({ value: m, label: m }))}
          onChange={set('market')}
        />
        <Select
          label="Risk"
          value={draft.risk}
          options={['low', 'medium', 'high'].map((r) => ({ value: r, label: r }))}
          onChange={set('risk')}
        />
        <Select
          label="Sides"
          value={draft.sides}
          options={strategy.sides.map((s) => ({ value: s, label: s }))}
          onChange={set('sides')}
        />
        <Field
          label="Budget (USDC)"
          inputMode="decimal"
          value={draft.budget}
          hint={`${strategy.budget.min}–${strategy.budget.max}`}
          onChange={(event) => {
            set('budget')(event.target.value);
          }}
        />
        <Field
          label="From"
          type="date"
          value={draft.from}
          onChange={(event) => {
            set('from')(event.target.value);
          }}
        />
        <Field
          label="To"
          type="date"
          value={draft.to}
          onChange={(event) => {
            set('to')(event.target.value);
          }}
        />
        <Field
          label="Verification from"
          type="date"
          value={draft.verifyFrom}
          hint="Empty: the last 30%"
          onChange={(event) => {
            set('verifyFrom')(event.target.value);
          }}
        />
      </div>
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      {available ? null : <Alert tone="warning">The worker is not reachable: backtests cannot run here.</Alert>}
      <Button type="submit" busy={busy} disabled={!available || busy}>
        Run backtest
      </Button>
    </form>
  );
}

function headline(metrics: BacktestMetrics | null): string {
  if (metrics === null) return '—';
  return `${percent(metrics.totalReturn)} · drawdown ${percent(metrics.maxDrawdown)} · Sharpe ${ratio(metrics.sharpe)} · ${String(metrics.trades)} trades`;
}

function RunRow({
  run,
  open,
  onToggle,
}: Readonly<{ run: BacktestRunSummary; open: boolean; onToggle: () => void }>): JSX.Element {
  const status = STATUS[run.status];
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 text-sm">
          <p className="font-medium text-zinc-100">
            {run.strategy} v{run.version} · {run.market} · {run.timeframe}{' '}
            <Badge tone={status.tone}>{status.label}</Badge>
          </p>
          <p className="text-xs text-zinc-500">
            {formatDate(run.periodFrom)} → {formatDate(run.periodTo)} · verification from {formatDate(run.verifyFrom)} ·
            budget {run.params.budget} · risk {run.params.risk} · {run.params.sides} · {run.origin} ·{' '}
            {formatAgo(run.createdAt)}
          </p>
          {run.error ? <p className="mt-1 text-xs text-red-300">{run.error}</p> : null}
          {run.status === 'done' ? (
            <p className="mt-1 text-xs text-zinc-300">
              Verification: {headline(run.verification)}
              <span className="text-zinc-500"> · calibration: {headline(run.calibration)}</span>
            </p>
          ) : null}
        </div>
        {run.status === 'done' ? (
          <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={onToggle}>
            {open ? 'Hide' : 'Details'}
          </Button>
        ) : null}
      </div>
      {open ? <RunDetail id={run.id} /> : null}
    </li>
  );
}

function Figures({ metrics }: Readonly<{ metrics: BacktestMetrics }>): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      <Stat label="Return" value={percent(metrics.totalReturn)} hint={formatUsd(metrics.netProfit)} />
      <Stat label="Max drawdown" value={percent(metrics.maxDrawdown)} />
      <Stat label="Sharpe" value={ratio(metrics.sharpe)} hint={`Sortino ${ratio(metrics.sortino)}`} />
      <Stat label="Trades" value={String(metrics.trades)} hint={`won ${percent(metrics.winRate)}`} />
      <Stat label="Profit factor" value={ratio(metrics.profitFactor)} hint={`exposure ${percent(metrics.exposure)}`} />
    </div>
  );
}

function PhaseTable({ phases }: Readonly<{ phases: readonly BacktestPhaseMetrics[] }>): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <thead className="text-zinc-500">
          <tr>
            <th className="py-1 pr-3 font-medium">Phase</th>
            <th className="py-1 pr-3 font-medium">Days</th>
            <th className="py-1 pr-3 font-medium">Return</th>
            <th className="py-1 pr-3 font-medium">Drawdown</th>
            <th className="py-1 pr-3 font-medium">Sharpe</th>
            <th className="py-1 pr-3 font-medium">Trades</th>
            <th className="py-1 pr-3 font-medium">Won</th>
            <th className="py-1 font-medium">Profit factor</th>
          </tr>
        </thead>
        <tbody className="text-zinc-200">
          {phases.map((p) => (
            <tr key={p.phase} className="border-t border-zinc-800">
              <td className="py-1 pr-3">{PHASE_LABEL[p.phase]}</td>
              <td className="py-1 pr-3">{p.days}</td>
              <td className="py-1 pr-3">{percent(p.totalReturn)}</td>
              <td className="py-1 pr-3">{percent(p.maxDrawdown)}</td>
              <td className="py-1 pr-3">{ratio(p.sharpe)}</td>
              <td className="py-1 pr-3">{p.trades}</td>
              <td className="py-1 pr-3">{percent(p.winRate)}</td>
              <td className="py-1">{ratio(p.profitFactor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function dataNote(segment: BacktestSegment): string {
  const { data, metrics } = segment;
  const notes = [
    `${String(data.bars)} candles (Hyperliquid ${String(data.sources.hyperliquid)}, Binance ${String(data.sources.binance)})`,
    `${String(data.gaps)} missing`,
    `fees ${formatUsd(metrics.fees)}`,
    `funding ${formatUsd(metrics.funding)}`,
  ];
  if (data.fundingMissing > 0) notes.push(`${String(data.fundingMissing)} hours held without a funding rate`);
  if (data.warmupShort) notes.push('warm-up shorter than the strategy asks');
  if (data.unfilled > 0) notes.push(`${String(data.unfilled)} orders past their worst price`);
  const blocked = Object.entries(data.blocked);
  if (blocked.length > 0) {
    const reasons = blocked.map(([reason, times]) => reason + ' ' + String(times));
    notes.push(`held back: ${reasons.join(', ')}`);
  }
  return notes.join(' · ');
}

function SegmentView({ title, segment }: Readonly<{ title: string; segment: BacktestSegment }>): JSX.Element {
  const points = segment.curve.map((p) => ({ ts: new Date(p.time).toISOString(), value: p.equity }));
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-zinc-100">
        {title}{' '}
        <span className="font-normal text-zinc-500">
          {isoDay(segment.from)} → {isoDay(segment.to)} · {segment.metrics.days} days
        </span>
      </p>
      <Figures metrics={segment.metrics} />
      <ValueChart points={points} busy={false} />
      <PhaseTable phases={segment.phases} />
      <p className="text-xs text-zinc-500">{dataNote(segment)}</p>
    </div>
  );
}

function RunDetail({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.backtestRun(id), [id]);
  const { data, error } = useApiData(fetcher, cacheKey('backtest-run', id));
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="mt-3 text-sm text-zinc-500">Loading…</p>;
  if (data.report === null) return <p className="mt-3 text-sm text-zinc-500">No report.</p>;
  return (
    <div className="mt-4 space-y-6">
      <SegmentView title="Verification" segment={data.report.verification} />
      <SegmentView title="Calibration" segment={data.report.calibration} />
    </div>
  );
}

/**
 * Backtests of the catalog's strategies (Agents 4-5, ADR 0044): run by the worker on the stored
 * history with the real costs, the verification apart from the calibration. The catalog will show
 * the verification only.
 */
export function BacktestsPanel(): JSX.Element {
  const { data, error, reload } = useApiData(api.operatorBacktests);
  const [open, setOpen] = useState<string | null>(null);
  const running = data?.runs.some((r) => r.status === 'running') ?? false;
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, RUNNING_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [running, reload]);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  return (
    <Card
      title="Backtests"
      description="A strategy of the catalog on the stored history, with Hyperliquid's fees, slippage and funding. Entries fill at the next candle's open; a candle that reaches both the stop and the take profit counts the stop. The verification runs apart from the calibration: it is what the catalog will show."
    >
      <LaunchForm
        strategies={data.strategies}
        available={data.available}
        onLaunched={() => {
          reload().catch(() => undefined);
        }}
      />
      {data.runs.length > 0 ? (
        <ul className="mt-4 divide-y divide-zinc-800 border-t border-zinc-800">
          {data.runs.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              open={open === run.id}
              onToggle={() => {
                setOpen(open === run.id ? null : run.id);
              }}
            />
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
