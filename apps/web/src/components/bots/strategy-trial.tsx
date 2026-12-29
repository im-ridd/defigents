'use client';

import type {
  BotsResponse,
  BotView,
  OperatorStrategy,
  StrategyBacktestResult,
  StrategyRunResult,
  StrategyStage,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Button, Card, cn, Fold } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { strategyHref } from '@/lib/catalog.ts';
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
  startChoice,
  stepLabel,
  stepQuestion,
  strategyKey,
  type StartChoice,
  type TrackStep,
} from '@/lib/strategies.ts';
import { botsOf, btcSwingsLine, evidenceNote, needsCalm, strategyTrial } from '@/lib/strategy-trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { StrategyRuns } from './backtests.tsx';
import { BotCard } from './bot-card.tsx';
import { Result } from './parts.tsx';
import { StartSheet } from './start-form.tsx';
import { TrialPage } from './trial-parts.tsx';
import { useAction } from './use-action.ts';

const POLL_MS = 30_000;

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
      <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">Newest on each market</p>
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
  onChanged,
}: Readonly<{ strategy: OperatorStrategy; onChanged: () => void }>): JSX.Element {
  const { busy, failure, act } = useAction(onChanged);
  const { id, version, next, stage } = strategy;
  const name = `${strategy.name} v${String(version)}`;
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

function BotCards({ bots }: Readonly<{ bots: readonly BotView[] }>): JSX.Element {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {bots.map((bot) => (
        <BotCard key={bot.id} bot={bot} lab />
      ))}
    </div>
  );
}

/** The bots that run the version, a new one, and the ones stopped before them. */
function Bots({ bots, onStart }: Readonly<{ bots: readonly BotView[]; onStart: (() => void) | null }>): JSX.Element {
  const stopped = bots.filter((b) => b.status === 'stopped');
  const active = bots.filter((b) => b.status !== 'stopped');
  return (
    <>
      <Card
        title={`Running bots (${String(active.length)})`}
        description={evidenceNote(active)}
        actions={
          onStart === null ? null : (
            <Button className={SMALL} onClick={onStart}>
              Start a bot
            </Button>
          )
        }
      >
        {active.length === 0 ? <p className="text-sm text-zinc-500">None now.</p> : <BotCards bots={active} />}
      </Card>
      {stopped.length === 0 ? null : (
        <Fold title={`Stopped bots (${String(stopped.length)})`} hint="They do not count in the result above.">
          <BotCards bots={stopped} />
        </Fold>
      )}
    </>
  );
}

function Details({
  strategy,
  onChanged,
}: Readonly<{ strategy: OperatorStrategy; onChanged: () => void }>): JSX.Element {
  const { results, next, id, version } = strategy;
  return (
    <>
      <Fold title="Backtests" hint="How it did on past prices, and a new run.">
        <Backtests runs={results.backtests} />
        <StrategyRuns id={id} version={version} />
      </Fold>
      <Fold title="Stage and results saved" hint={`${STAGE_LABEL[strategy.stage]}. ${STAGE_NOTE[strategy.stage]}`}>
        <StageTrack strategy={strategy} />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Runs label="All your paper bots" run={results.paper} />
          <Runs label="All your live bots" run={results.live} />
        </div>
        {next === null ? null : <NextStep next={next} />}
        {strategy.stage === 'retired' ? null : (
          <Link href={strategyHref(strategy)} className="inline-flex text-sm text-emerald-400 hover:underline">
            See its page as users would
          </Link>
        )}
        <StrategyActions strategy={strategy} onChanged={onChanged} />
      </Fold>
    </>
  );
}

/** Whether this workspace may start a bot with the version. */
const startable = (data: BotsResponse | undefined, key: string): boolean =>
  data?.strategies.some((s) => strategyKey(s) === key) ?? false;

/**
 * A strategy's version on trial (Agents 4-8): where it is and what is missing, the bots that run it,
 * then its backtests and its stage, folded.
 */
export function StrategyTrialPage({
  tenantId,
  strategy: key,
}: Readonly<{ tenantId: string; /** `strategyKey` of the version. */ strategy: string }>): JSX.Element {
  const strategies = useApiData(api.operatorStrategies, cacheKey('operator-strategies'));
  const loadBots = useCallback(() => api.bots(tenantId), [tenantId]);
  const bots = useApiData(loadBots, cacheKey('bots', tenantId));
  const reloadStrategies = strategies.reload;
  const reloadBots = bots.reload;
  const reload = useCallback(async () => {
    await Promise.all([reloadStrategies(), reloadBots()]);
  }, [reloadStrategies, reloadBots]);
  usePoll(reload, POLL_MS, true);
  // A bot that moves to this version comes here with the form asked for in the address (`switchHref`).
  const params = useSearchParams();
  const [starting, setStarting] = useState<StartChoice | null>(() => startChoice(params));
  const close = useCallback(() => {
    setStarting(null);
  }, []);
  const changed = (): void => {
    reload().catch(() => undefined);
  };
  const strategy = strategies.data?.strategies.find((s) => strategyKey(s) === key);
  const error = strategies.error ?? bots.error;
  const missing = strategies.data !== undefined && strategy === undefined ? 'This strategy does not exist.' : null;
  const own = strategy === undefined ? [] : botsOf(strategy, bots.data?.bots ?? []);
  const ready = strategy !== undefined && bots.data !== undefined;
  const btc = bots.data?.btcSwings ?? null;
  return (
    <TrialPage
      trial={ready ? strategyTrial(strategy, own) : undefined}
      failure={error === undefined ? missing : errorMessage(error)}
      details={ready ? <Details strategy={strategy} onChanged={changed} /> : null}
    >
      {ready ? (
        <>
          {strategy.changed ? (
            <Alert tone="error">
              Its definition changed since it was put on trial: these results are of another one.
            </Alert>
          ) : null}
          {needsCalm(strategy) && btc !== null ? <p className="text-sm text-zinc-300">{btcSwingsLine(btc)}</p> : null}
          <Bots
            bots={own}
            onStart={
              startable(bots.data, key)
                ? () => {
                    setStarting({ strategy: key });
                  }
                : null
            }
          />
        </>
      ) : null}
      <StartSheet
        open={starting !== null}
        onClose={close}
        tenantId={tenantId}
        data={bots.data}
        choice={starting ?? undefined}
        lab
        onChanged={changed}
        onStarted={close}
      />
    </TrialPage>
  );
}
