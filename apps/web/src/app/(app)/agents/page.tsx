'use client';

import type { AgentsStatusResponse } from '@defigents/api-contract';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { AgentsIntro } from '@/components/agents/intro.tsx';
import { AgentsLog } from '@/components/agents/log.tsx';
import { AgentsOverview } from '@/components/agents/overview.tsx';
import { AgentsSecurity } from '@/components/agents/security.tsx';
import { useAgentsPortfolio } from '@/components/agents/values.tsx';
import { ManagedWallets } from '@/components/agents/wallets.tsx';
import { BotsTab } from '@/components/bots/bots-tab.tsx';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { managedValues, readWalletsOf } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';

/** While they show, how often the bots' results are read again. */
const BOTS_POLL_MS = 30_000;

type Tab = 'overview' | 'wallets' | 'bots' | 'log' | 'security';

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'wallets', label: 'Wallets' },
  { value: 'bots', label: 'Bots' },
  { value: 'log', label: 'Log' },
  { value: 'security', label: 'Security' },
];
const SECTION_ORDER: readonly Tab[] = TABS.map((t) => t.value);

const TITLE = 'Agents';
const DESCRIPTION = 'Wallets the platform manages for you, and the bots that use them.';

function linkedTab(value: string | null): Tab {
  return TABS.find((t) => t.value === value)?.value ?? 'overview';
}

/** Agents is on, with the notice in force accepted: before that there is nothing to show. */
function isOn(status: AgentsStatusResponse | undefined): boolean {
  return status !== undefined && status.enabled && status.acceptedNotice === status.currentNotice;
}

function Agents(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const loadStatus = useCallback(() => (tenantId ? api.agents(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const loadWallets = useCallback(
    () => (tenantId ? api.managedWallets(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const status = useApiData(loadStatus, cacheKey('agents', tenantId));
  const wallets = useApiData(loadWallets, cacheKey('managed-wallets', tenantId));
  // Their balances: the read wallets of each managed wallet, valued in the portfolio of Agents (1b).
  const loadRead = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const read = useApiData(loadRead, cacheKey('wallets', tenantId));
  const portfolio = useAgentsPortfolio(tenantId);
  const money = useMoney(portfolio.data);
  // The tab lives in the address (`/agents?tab=wallets`), as in the other sections.
  const params = useSearchParams();
  const [tab, setChosen] = useState<Tab>(linkedTab(params.get('tab')));
  const setTab = useCallback((next: Tab) => {
    setChosen(next);
    const query = new URLSearchParams(window.location.search);
    query.set('tab', next);
    window.history.replaceState(null, '', `?${query.toString()}`);
  }, []);
  const visited = useVisited(tab, SECTION_ORDER);
  const reloadStatus = status.reload;
  const reloadWallets = wallets.reload;
  const reloadRead = read.reload;
  const reloadPortfolio = portfolio.reload;
  const reload = useCallback(async () => {
    await Promise.all([reloadStatus(), reloadWallets(), reloadRead(), reloadPortfolio()]);
  }, [reloadStatus, reloadWallets, reloadRead, reloadPortfolio]);
  const toWallets = useCallback(() => {
    setTab('wallets');
  }, [setTab]);
  const toBots = useCallback(() => {
    setTab('bots');
  }, [setTab]);
  const current = isOn(status.data);
  const loadBots = useCallback(
    () => (tenantId && current ? api.bots(tenantId) : Promise.resolve(undefined)),
    [tenantId, current],
  );
  const bots = useApiData(loadBots, current ? cacheKey('bots', tenantId) : undefined);
  usePoll(bots.reload, BOTS_POLL_MS, current && (tab === 'overview' || tab === 'bots'));

  const failure = status.error ?? wallets.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  if (!tenantId || !status.data || !wallets.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (!current) {
    return (
      <Page title={TITLE} width="wide" description={DESCRIPTION}>
        {status.data.enabled ? (
          <Alert tone="info">The notice changed since Agents was turned on: read it again to go on.</Alert>
        ) : null}
        <AgentsIntro tenantId={tenantId} status={status.data} onActivated={reload} />
      </Page>
    );
  }
  const values = portfolio.data && read.data ? managedValues(portfolio.data, read.data.wallets) : undefined;
  const readWallets = readWalletsOf(read.data?.wallets ?? []);
  return (
    <Page title={TITLE} width="wide" description={DESCRIPTION}>
      <SwipeSections label="Section" options={TABS} value={tab} onChange={setTab}>
        <KeptSection shown={tab === 'overview'} visited={visited.has('overview')}>
          <AgentsOverview
            tenantId={tenantId}
            status={status.data}
            wallets={wallets.data.wallets}
            portfolio={portfolio.data}
            values={values}
            money={money}
            bots={bots.data}
            onBots={toBots}
            onWallets={toWallets}
            onChanged={reload}
          />
        </KeptSection>
        <KeptSection shown={tab === 'wallets'} visited={visited.has('wallets')}>
          <ManagedWallets
            tenantId={tenantId}
            status={status.data}
            wallets={wallets.data.wallets}
            values={values}
            readWallets={readWallets}
            portfolio={portfolio.data}
            money={money}
            onChanged={reload}
          />
        </KeptSection>
        <KeptSection shown={tab === 'bots'} visited={visited.has('bots')}>
          <BotsTab tenantId={tenantId} canManage={status.data.canManage} bots={bots} onWallets={toWallets} />
        </KeptSection>
        <KeptSection shown={tab === 'log'} visited={visited.has('log')}>
          <AgentsLog tenantId={tenantId} wallets={wallets.data.wallets} portfolio={portfolio.data} onSettled={reload} />
        </KeptSection>
        <KeptSection shown={tab === 'security'} visited={visited.has('security')}>
          <AgentsSecurity tenantId={tenantId} status={status.data} />
        </KeptSection>
      </SwipeSections>
    </Page>
  );
}

/**
 * Agents (ADR 0040): turning it on after the notice, the platform's state with "Pause all", the
 * managed wallets as cards opening their page (`/agents/wallet`), the bots with the catalog of
 * strategies (4-9), the Log of what the wallets sent and, in Security, the address book of withdrawals.
 */
export default function AgentsPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Agents />
    </Suspense>
  );
}
