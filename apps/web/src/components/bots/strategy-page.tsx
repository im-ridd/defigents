'use client';

import type { CatalogStrategy } from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Button, Card, cn, Stat, Toggle } from '@/components/ui.tsx';
import { ValueChart, type ChartFormat } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import {
  curvePoints,
  howItTrades,
  PAST_RESULTS,
  RESULT_LABEL,
  RESULT_NOTE,
  shownResult,
  testedMarkets,
  type ResultKind,
  type ShownResult,
} from '@/lib/catalog.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { signedPercent, tone } from '@/lib/pnl.ts';
import { percent, ratio } from '@/lib/ratios.ts';
import { strategyKey, strategyTrialHref } from '@/lib/strategies.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { CatalogBadges } from './catalog-card.tsx';
import { WIDE } from './choices.tsx';
import { StartSheet } from './start-form.tsx';

const KINDS = (['backtest', 'paper', 'live'] as const).map((value) => ({ value, label: RESULT_LABEL[value] }));

const NO_RESULT: Readonly<Record<ResultKind, string>> = {
  backtest: 'No backtest of it was saved yet.',
  paper: 'None of our paper bots ran it long enough to tell.',
  live: 'None of our bots ran it with real funds yet.',
};

const inPercent: ChartFormat = (value, style) => signedPercent(value * 100, style === 'compact' ? 1 : 2) || '0%';

function Figures({ result }: Readonly<{ result: ShownResult }>): JSX.Element {
  const { maxDrawdown, trades, won, sharpe, days } = result;
  return (
    <div className="grid grid-cols-3 gap-2">
      <Stat label="Drop" value={percent(maxDrawdown)} hint="Largest, from a peak" />
      <Stat label="Trades" value={String(trades)} hint={won === null ? 'Closed' : `${percent(won)} won`} />
      {days === null ? (
        <Stat label="Sharpe" value={ratio(sharpe)} hint="Yearly" />
      ) : (
        <Stat label="Days" value={String(days)} hint="Of the oldest bot" />
      )}
    </div>
  );
}

function Results({ strategy }: Readonly<{ strategy: CatalogStrategy }>): JSX.Element {
  const [kind, setKind] = useState<ResultKind>('backtest');
  const markets = testedMarkets(strategy);
  const [picked, setPicked] = useState<string | null>(null);
  const market = picked ?? markets[0];
  const result = shownResult(strategy, kind, market);
  const points = curvePoints(result?.curve ?? []);
  return (
    <Card title="Results">
      <div className="space-y-4">
        <Toggle label="Results of" options={KINDS} value={kind} onChange={setKind} className={WIDE} />
        <div className="flex min-h-9 items-center justify-between gap-3">
          <p className={cn('text-3xl font-semibold tabular-nums', tone(result?.totalReturn ?? null))}>
            {result === null ? '—' : inPercent(result.totalReturn, 'full')}
          </p>
          {kind === 'backtest' && markets.length > 1 && market !== undefined ? (
            <Toggle
              label="Market"
              options={markets.map((m) => ({ value: m, label: m }))}
              value={market}
              onChange={setPicked}
            />
          ) : null}
        </div>
        {result === null ? <p className="text-sm text-zinc-500">{NO_RESULT[kind]}</p> : null}
        {points.length > 1 ? <ValueChart points={points} busy={false} format={inPercent} /> : null}
        {result === null ? null : <Figures result={result} />}
        <p className="text-xs text-zinc-500">
          {RESULT_NOTE[kind]}
          {strategy.results === null ? '' : ` Updated ${formatDate(strategy.results.savedAt)}.`}
        </p>
        <Alert tone="warning">{PAST_RESULTS} You can lose money.</Alert>
      </div>
    </Card>
  );
}

function HowItTrades({ strategy }: Readonly<{ strategy: CatalogStrategy }>): JSX.Element {
  return (
    <Card title="How it trades">
      <dl className="space-y-2.5 text-sm">
        {howItTrades(strategy).map(({ label, value }) => (
          <div key={label} className="flex items-baseline justify-between gap-4">
            <dt className="shrink-0 text-zinc-400">{label}</dt>
            <dd className="text-right text-zinc-100 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** The Bots tab, or the trial in the Lab the operator came from while it is not published. */
function backOf(strategy: CatalogStrategy | undefined): { href: string; label: string } {
  if (strategy === undefined || strategy.stage === 'published') return { href: '/agents?tab=bots', label: 'Bots' };
  return { href: strategyTrialHref(strategy), label: 'Lab' };
}

function versionLine({ version, publishedAt }: CatalogStrategy): string {
  return publishedAt === null
    ? `Version ${String(version)}`
    : `Version ${String(version)} · published ${formatDate(publishedAt)}`;
}

function Detail({ tenantId, strategy }: Readonly<{ tenantId: string; strategy: CatalogStrategy }>): JSX.Element {
  const router = useRouter();
  const loadBots = useCallback(() => api.bots(tenantId), [tenantId]);
  const loadStatus = useCallback(() => api.agents(tenantId), [tenantId]);
  const bots = useApiData(loadBots, cacheKey('bots', tenantId));
  const status = useApiData(loadStatus, cacheKey('agents', tenantId));
  const [starting, setStarting] = useState(false);
  const close = useCallback(() => {
    setStarting(false);
  }, []);
  return (
    <>
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{strategy.name}</h1>
            <p className="mt-1 text-sm text-zinc-400">{versionLine(strategy)}</p>
          </div>
          <CatalogBadges strategy={strategy} />
        </div>
        <p className="text-sm text-zinc-300">{strategy.summary}</p>
      </header>
      <Results strategy={strategy} />
      <HowItTrades strategy={strategy} />
      {status.data?.canManage ? (
        <Button
          className="w-full"
          disabled={bots.data === undefined}
          onClick={() => {
            setStarting(true);
          }}
        >
          Start a bot
        </Button>
      ) : null}
      {bots.error === undefined ? null : <Alert tone="error">{errorMessage(bots.error)}</Alert>}
      <StartSheet
        open={starting}
        onClose={close}
        tenantId={tenantId}
        data={bots.data}
        choice={{ strategy: strategyKey(strategy) }}
        lab={false}
        onChanged={() => {
          bots.reload().catch(() => undefined);
        }}
        onStarted={() => {
          router.push(backOf(strategy).href);
        }}
      />
    </>
  );
}

/** One strategy of the catalog: its results with their curve, how it trades, and a new bot (Agents 4-9). */
export function StrategyPage({
  tenantId,
  strategy: key,
}: Readonly<{ tenantId: string; /** `strategyKey` of the version. */ strategy: string }>): JSX.Element {
  const load = useCallback(() => api.strategies(tenantId), [tenantId]);
  const { data, error } = useApiData(load, cacheKey('strategies', tenantId));
  const strategy = data?.strategies.find((s) => strategyKey(s) === key);
  const back = backOf(strategy);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href={back.href} className="inline-flex text-sm text-zinc-400 hover:text-zinc-100">
        ← {back.label}
      </Link>
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {strategy === undefined ? null : <Detail tenantId={tenantId} strategy={strategy} />}
      {data !== undefined && strategy === undefined ? (
        <Alert tone="info">This strategy is not in the catalog, or a newer version took its place.</Alert>
      ) : null}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </div>
  );
}
