'use client';

import type { CatalogStrategy } from '@defigents/api-contract';
import { useRouter } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Button, cn, Columns, Facts, Section, Stat, Toggle } from '@/components/ui.tsx';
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
import { BackPage } from './back-page.tsx';
import { CatalogBadges } from './catalog-row.tsx';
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
    <div className="grid grid-cols-3 gap-4">
      <Stat compact label="Drop" value={percent(maxDrawdown)} hint="Largest, from a peak" />
      <Stat compact label="Trades" value={String(trades)} hint={won === null ? 'Closed' : `${percent(won)} won`} />
      {days === null ? (
        <Stat compact label="Sharpe" value={ratio(sharpe)} hint="Yearly" />
      ) : (
        <Stat compact label="Days" value={String(days)} hint="Of the oldest bot" />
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
    <Section title="Results">
      <div className="space-y-5">
        <Toggle
          label="Results of"
          options={KINDS}
          value={kind}
          onChange={setKind}
          className={cn(WIDE, 'sm:max-w-md')}
        />
        <div className="flex min-h-9 items-center justify-between gap-3">
          <p className={cn('text-4xl font-medium tracking-tight tabular-nums', tone(result?.totalReturn ?? null))}>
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
        {result === null ? <p className="text-sm text-mute">{NO_RESULT[kind]}</p> : null}
        {points.length > 1 ? <ValueChart points={points} busy={false} format={inPercent} /> : null}
        {result === null ? null : <Figures result={result} />}
        <p className="text-xs text-mute">
          {RESULT_NOTE[kind]}
          {strategy.results === null ? '' : ` Updated ${formatDate(strategy.results.savedAt)}.`}
        </p>
        <Alert tone="warning">{PAST_RESULTS} You can lose money.</Alert>
      </div>
    </Section>
  );
}

function HowItTrades({ strategy }: Readonly<{ strategy: CatalogStrategy }>): JSX.Element {
  return (
    <Section title="How it trades">
      <Facts rows={howItTrades(strategy)} />
    </Section>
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
            <p className="mt-1 text-sm text-sub">{versionLine(strategy)}</p>
          </div>
          <CatalogBadges strategy={strategy} />
        </div>
        <p className="max-w-prose text-sm text-sub">{strategy.summary}</p>
      </header>
      <Columns
        side={
          <>
            <HowItTrades strategy={strategy} />
            {status.data?.canManage ? (
              <div>
                <Button
                  className="w-full"
                  disabled={bots.data === undefined}
                  onClick={() => {
                    setStarting(true);
                  }}
                >
                  Start a bot
                </Button>
              </div>
            ) : null}
          </>
        }
      >
        <Results strategy={strategy} />
        {bots.error === undefined ? null : <Alert tone="error">{errorMessage(bots.error)}</Alert>}
      </Columns>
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
    <BackPage href={back.href} label={back.label}>
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {strategy === undefined ? null : <Detail tenantId={tenantId} strategy={strategy} />}
      {data !== undefined && strategy === undefined ? (
        <Alert tone="info">This strategy is not in the catalog, or a newer version took its place.</Alert>
      ) : null}
      {data === undefined && error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
    </BackPage>
  );
}
