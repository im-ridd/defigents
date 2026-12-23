'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { startChoice, strategyKey, type StartChoice } from '@/lib/strategies.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BacktestsPanel } from './backtests.tsx';
import { BotList } from './bot-list.tsx';
import { FundingPanel } from './funding.tsx';
import { StartSheet } from './start-form.tsx';
import { Strategies } from './strategies.tsx';

const POLL_MS = 30_000;

type Tab = 'bots' | 'strategies' | 'backtests' | 'funding';

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'bots', label: 'Bots' },
  { value: 'strategies', label: 'Strategies' },
  { value: 'backtests', label: 'Backtests' },
  { value: 'funding', label: 'Funding' },
];

/** Writes the tab in the address, and drops what asked for the form of a new bot. */
function showTab(tab: Tab): void {
  window.history.replaceState(null, '', `?tab=${tab}`);
}

/**
 * The Bot lab: the platform's own bots under test (ADR 0044), the strategies they run and the
 * backtests behind them. In paper the engine follows the real candles and fills the orders in
 * simulated books at the live price, with the backtest's costs; live it trades the wallet on
 * Hyperliquid within its mandate. Users start theirs from the Bots tab of Agents (4-9).
 */
export function BotLab({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const fetcher = useCallback(() => api.bots(tenantId), [tenantId]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('bots', tenantId));
  usePoll(reload, POLL_MS, true);
  // The tab lives in the address (`/agents/lab?tab=backtests`), as in the other sections.
  const params = useSearchParams();
  const [tab, setChosen] = useState<Tab>(TABS.find((t) => t.value === params.get('tab'))?.value ?? 'bots');
  const setTab = useCallback((next: Tab) => {
    setChosen(next);
    showTab(next);
  }, []);
  const visited = useVisited(tab);
  /** The form is open, on a strategy when one was picked (or asked for by a bot that moves to a newer version). */
  const [starting, setStarting] = useState<{ choice?: StartChoice } | null>(() => {
    const choice = startChoice(params);
    return choice === null ? null : { choice };
  });
  const close = useCallback(() => {
    setStarting(null);
    showTab(tab);
  }, [tab]);
  const changed = (): void => {
    reload().catch(() => undefined);
  };
  return (
    <Page
      title="Bot lab"
      width="wide"
      description="Strategies under test. Paper bots follow the real market with simulated money."
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <SwipeSections label="Section" options={TABS} value={tab} onChange={setTab}>
        <KeptSection shown={tab === 'bots'} visited={visited.has('bots')}>
          {data ? (
            <BotList
              data={data}
              onNew={() => {
                setStarting({});
              }}
            />
          ) : (
            <Loading failed={error !== undefined} />
          )}
        </KeptSection>
        <KeptSection shown={tab === 'strategies'} visited={visited.has('strategies')}>
          <Strategies
            startable={new Set(data?.strategies.map(strategyKey))}
            onStart={(strategy) => {
              setStarting({ choice: { strategy } });
            }}
            onChanged={changed}
          />
        </KeptSection>
        <KeptSection shown={tab === 'backtests'} visited={visited.has('backtests')}>
          <BacktestsPanel />
        </KeptSection>
        <KeptSection shown={tab === 'funding'} visited={visited.has('funding')}>
          <FundingPanel />
        </KeptSection>
      </SwipeSections>
      <StartSheet
        open={starting !== null}
        onClose={close}
        tenantId={tenantId}
        data={data}
        choice={starting?.choice}
        lab
        onChanged={changed}
        onStarted={() => {
          close();
          setTab('bots');
        }}
      />
    </Page>
  );
}

function Loading({ failed }: Readonly<{ failed: boolean }>): JSX.Element | null {
  return failed ? null : <p className="text-sm text-zinc-500">Loading…</p>;
}
