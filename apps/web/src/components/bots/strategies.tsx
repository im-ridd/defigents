'use client';

import type {
  OperatorStrategy,
  StrategyBacktestResult,
  StrategyRunResult,
  StrategyStage,
} from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, Button, Card, cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDate } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { signedPercent, tone } from '@/lib/pnl.ts';
import { percent, ratio } from '@/lib/ratios.ts';
import {
  runLine,
  runPercent,
  STAGE_LABEL,
  STAGE_NOTE,
  stageTrack,
  stepLabel,
  stepQuestion,
  type TrackStep,
} from '@/lib/strategies.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { Result } from './parts.tsx';
import { strategyKey } from './select.tsx';

const POLL_MS = 60_000;

const TRACK_BAR: Readonly<Record<TrackStep['state'], string>> = {
  done: 'bg-emerald-500/50',
  current: 'bg-emerald-400',
  ahead: 'bg-zinc-800',
  closed: 'bg-zinc-800/40',
};
const TRACK_TEXT: Readonly<Record<TrackStep['state'], string>> = {
  done: 'text-zinc-400',
  current: 'font-semibold text-emerald-300',
  ahead: 'text-zinc-500',
  closed: 'text-zinc-600 line-through',
};

/** Where the version is on its way to being published. */
function StageTrack({ strategy }: Readonly<{ strategy: OperatorStrategy }>): JSX.Element | null {
  const steps = stageTrack(strategy);
  if (steps.length === 0) return null;
  return (
    <ol aria-label="Stages" className="grid grid-cols-5 gap-1.5">
      {steps.map(({ stage, state }) => (
        <li key={stage} aria-current={state === 'current' ? 'step' : undefined} className="min-w-0">
          <span aria-hidden className={cn('block h-1 rounded-full', TRACK_BAR[state])} />
          <span className={cn('mt-1.5 block text-[11px] sm:text-xs', TRACK_TEXT[state])}>{STAGE_LABEL[stage]}</span>
        </li>
      ))}
    </ol>
  );
}

function BacktestRow({ run }: Readonly<{ run: StrategyBacktestResult }>): JSX.Element {
  return (
    <li className="tabular-nums">
      <span className="flex items-baseline justify-between gap-3 font-medium">
        <span className="text-zinc-100">{run.market}</span>
        <span className={tone(run.totalReturn)}>{signedPercent(run.totalReturn * 100)}</span>
      </span>
      <span className="block text-xs text-zinc-500">
        Drawdown {percent(run.maxDrawdown)} · Sharpe {ratio(run.sharpe)} · {run.trades} trades
      </span>
      <span className="block text-xs text-zinc-500">Since {formatDate(run.verifyFrom)}</span>
    </li>
  );
}

function Backtests({ runs }: Readonly<{ runs: readonly StrategyBacktestResult[] }>): JSX.Element {
  return (
    <div className="min-w-0 rounded-xl bg-zinc-950/60 p-3">
      <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">Backtest, verification</p>
      {runs.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">No backtest completed yet.</p>
      ) : (
        <ul className="mt-2 space-y-2 text-sm">
          {runs.map((run) => (
            <BacktestRow key={run.market} run={run} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Runs({ label, run }: Readonly<{ label: string; run: StrategyRunResult }>): JSX.Element {
  return (
    <div className="min-w-0 rounded-xl bg-zinc-950/60 p-3">
      <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">{label}</p>
      <p className="mt-2 text-lg font-semibold">
        <Result value={run.bots === 0 ? null : run.result} />{' '}
        <span className="text-xs font-normal text-zinc-500 tabular-nums">{signedPercent(runPercent(run))}</span>
      </p>
      <p className="mt-0.5 text-xs text-zinc-500">{runLine(run)}</p>
    </div>
  );
}

/** What the next stage still asks, or that it is open. */
function NextStep({ next }: Readonly<{ next: NonNullable<OperatorStrategy['next']> }>): JSX.Element {
  const open = next.missing.length === 0;
  const notes = open ? next.warnings : next.missing;
  return (
    <div className="text-sm">
      <p className="text-zinc-300">
        Next: <span className="font-medium text-zinc-100">{STAGE_LABEL[next.to]}</span>
        {open ? <span className="text-emerald-300"> · ready</span> : null}
      </p>
      {notes.length === 0 ? null : (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-zinc-400">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SMALL = 'px-3 py-1.5 text-xs';

function StrategyActions({
  strategy,
  onStart,
  onChanged,
}: Readonly<{ strategy: OperatorStrategy; onStart: (() => void) | null; onChanged: () => void }>): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { id, version, next, stage } = strategy;
  const name = `${strategy.name} v${String(version)}`;
  const act = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setFailure(null);
    action()
      .then(onChanged)
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const advance = (to: StrategyStage, warnings: readonly string[]): void => {
    if (!globalThis.confirm(stepQuestion(name, to, warnings))) return;
    const step = () => api.advanceStrategy(id, version, to);
    act(to === 'published' ? () => withReauth(step) : step);
  };
  const retire = (): void => {
    if (globalThis.confirm(stepQuestion(name, 'retired', []))) act(() => api.retireStrategy(id, version));
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {onStart === null ? null : (
          <Button className={SMALL} onClick={onStart}>
            Start a bot
          </Button>
        )}
        {next?.missing.length === 0 ? (
          <Button
            variant="secondary"
            className={SMALL}
            busy={busy}
            onClick={() => {
              advance(next.to, next.warnings);
            }}
          >
            {stepLabel(next.to)}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          className={SMALL}
          busy={busy}
          onClick={() => {
            act(() => api.saveStrategyResults(id, version));
          }}
        >
          Update results
        </Button>
        {stage === 'retired' ? null : (
          <Button variant="danger" className={SMALL} busy={busy} onClick={retire}>
            Retire
          </Button>
        )}
      </div>
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <p className="text-xs text-zinc-500">
        {strategy.savedAt === null
          ? 'Results not saved for the catalog yet.'
          : `Results saved for the catalog ${formatAgo(strategy.savedAt)}.`}
      </p>
    </div>
  );
}

function StageBadges({ strategy }: Readonly<{ strategy: OperatorStrategy }>): JSX.Element {
  const { stage } = strategy;
  return (
    <span className="flex flex-wrap gap-1.5">
      <Badge tone={stage === 'live' || stage === 'published' ? 'good' : 'neutral'}>{STAGE_LABEL[stage]}</Badge>
      {strategy.paperOnly ? <Badge tone="warn">Paper only</Badge> : null}
      {strategy.changed ? <Badge tone="bad">Definition changed</Badge> : null}
    </span>
  );
}

function StrategyCard({
  strategy,
  onStart,
  onChanged,
}: Readonly<{ strategy: OperatorStrategy; onStart: (() => void) | null; onChanged: () => void }>): JSX.Element {
  const { results, next } = strategy;
  return (
    <Card
      title={`${strategy.name} v${String(strategy.version)}`}
      description={strategy.summary}
      actions={<StageBadges strategy={strategy} />}
    >
      <div className="space-y-4">
        <StageTrack strategy={strategy} />
        <p className="text-xs text-zinc-500">
          {STAGE_NOTE[strategy.stage]} It decides on {strategy.timeframe} candles, on {strategy.markets.join(', ')}.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <Backtests runs={results.backtests} />
          <Runs label="Your paper bots" run={results.paper} />
          <Runs label="Your live bots" run={results.live} />
        </div>
        {next === null ? null : <NextStep next={next} />}
        <StrategyActions strategy={strategy} onStart={onStart} onChanged={onChanged} />
      </div>
    </Card>
  );
}

/**
 * The strategies' versions (Agents 4-8): the stage of each, what it did in the backtests and on the
 * operator's bots, and the way on: to the next stage, or out of the catalog.
 */
export function Strategies({
  startable,
  onStart,
  onChanged,
}: Readonly<{
  /** The versions this workspace may start a bot with (`strategyKey`). */
  startable: ReadonlySet<string>;
  onStart: (strategy: string) => void;
  /** A stage changed: what may be started changed with it. */
  onChanged: () => void;
}>): JSX.Element {
  const { data, error, reload } = useApiData(api.operatorStrategies, cacheKey('operator-strategies'));
  usePoll(reload, POLL_MS, true);
  const changed = (): void => {
    reload().catch(() => undefined);
    onChanged();
  };
  if (data === undefined) {
    if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
    return <p className="text-sm text-zinc-500">Loading…</p>;
  }
  return (
    <div className="space-y-4">
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data.strategies.map((strategy) => {
        const key = strategyKey(strategy);
        const start = (): void => {
          onStart(key);
        };
        return (
          <StrategyCard key={key} strategy={strategy} onStart={startable.has(key) ? start : null} onChanged={changed} />
        );
      })}
    </div>
  );
}
