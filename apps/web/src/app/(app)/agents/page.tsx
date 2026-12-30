'use client';

import type { AgentsStatusResponse } from '@defigents/api-contract';
import { Suspense, useCallback, type JSX } from 'react';
import { AgentsIntro } from '@/components/agents/intro.tsx';
import { AgentsOverview } from '@/components/agents/overview.tsx';
import { StopEverything } from '@/components/agents/pause-all.tsx';
import { useAgentsPortfolio } from '@/components/agents/values.tsx';
import { ManagedWallets } from '@/components/agents/wallets.tsx';
import { WithdrawalAddresses } from '@/components/agents/withdrawal-addresses.tsx';
import { BotsTab } from '@/components/bots/bots-tab.tsx';
import { Lab } from '@/components/bots/lab.tsx';
import { PausedBots } from '@/components/bots/paused-bots.tsx';
import { KeptSection, SwipeSections, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Columns, Page } from '@/components/ui.tsx';
import { managedValues, readWalletsOf } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { onTrial } from '@/lib/bots.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { agentsTab, agentsTabs } from '@/lib/sections.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useAddressTab } from '@/lib/use-address-tab.ts';
import { usePoll } from '@/lib/use-poll.ts';

/** While they show, how often the bots' results are read again. */
const BOTS_POLL_MS = 30_000;

const SECTION_ORDER = agentsTabs(true).map((t) => t.value);

const TITLE = 'Agents';
const DESCRIPTION = 'Wallets the platform manages for you, and the bots that use them.';

/** Agents is on, with the notice in force accepted: before that there is nothing to show. */
function isOn(status: AgentsStatusResponse | undefined): boolean {
  return status !== undefined && status.enabled && status.acceptedNotice === status.currentNotice;
}

function Agents(): JSX.Element {
  const { me, tenant } = useSession();
  const { operator } = me;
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
  const [tab, setTab] = useAddressTab(useCallback((value: string | null) => agentsTab(value, operator), [operator]));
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
  const toLab = useCallback(() => {
    setTab('lab');
  }, [setTab]);
  const current = isOn(status.data);
  const loadBots = useCallback(
    () => (tenantId && current ? api.bots(tenantId) : Promise.resolve(undefined)),
    [tenantId, current],
  );
  const bots = useApiData(loadBots, current ? cacheKey('bots', tenantId) : undefined);
  usePoll(bots.reload, BOTS_POLL_MS, current && tab !== 'lab');

  const failure = status.error ?? wallets.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  if (!tenantId || !status.data || !wallets.data) return <p className="text-sm text-mute">Loading…</p>;
  if (!current) {
    return (
      <Page title={TITLE} width="full" description={DESCRIPTION}>
        {status.data.enabled ? (
          <Alert tone="info">The notice changed since Agents was turned on: read it again to go on.</Alert>
        ) : null}
        <AgentsIntro tenantId={tenantId} status={status.data} onActivated={reload} />
      </Page>
    );
  }
  const reloadBots = (): void => {
    bots.reload().catch(() => undefined);
  };
  const values = portfolio.data && read.data ? managedValues(portfolio.data, read.data.wallets) : undefined;
  const allBots = bots.data?.bots ?? [];
  const strategies = bots.data?.strategies ?? [];
  // What the operator has on trial shows in the Lab only: elsewhere is the real money.
  const shownBots = me.operator ? allBots.filter((b) => !onTrial(b, strategies)) : allBots;
  const readWallets = readWalletsOf(read.data?.wallets ?? []);
  return (
    <Page title={TITLE} width="full" description={DESCRIPTION}>
      <SwipeSections label="Section" options={agentsTabs(operator)} value={tab} onChange={setTab}>
        <KeptSection shown={tab === 'overview'} visited={visited.has('overview')}>
          <AgentsOverview
            tenantId={tenantId}
            status={status.data}
            wallets={wallets.data.wallets}
            portfolio={portfolio.data}
            values={values}
            money={money}
            bots={shownBots}
            allBots={allBots}
            live={tab === 'overview'}
            onBots={toBots}
            onWallets={toWallets}
            onChanged={reload}
          />
        </KeptSection>
        <KeptSection shown={tab === 'wallets'} visited={visited.has('wallets')}>
          <Columns
            side={
              <>
                <WithdrawalAddresses tenantId={tenantId} status={status.data} />
                <StopEverything tenantId={tenantId} status={status.data} onChanged={reload} />
              </>
            }
          >
            <ManagedWallets
              tenantId={tenantId}
              status={status.data}
              wallets={wallets.data.wallets}
              values={values}
              readWallets={readWallets}
              portfolio={portfolio.data}
              money={money}
              bots={allBots}
              onChanged={reload}
            />
          </Columns>
        </KeptSection>
        <KeptSection shown={tab === 'bots'} visited={visited.has('bots')}>
          <div className="space-y-6">
            <PausedBots
              tenantId={tenantId}
              status={status.data}
              wallets={wallets.data.wallets}
              bots={shownBots}
              onChanged={reloadBots}
            />
            <BotsTab
              tenantId={tenantId}
              canManage={status.data.canManage}
              bots={bots}
              shown={shownBots}
              onWallets={toWallets}
              onLab={toLab}
            />
          </div>
        </KeptSection>
        {me.operator ? (
          <KeptSection shown={tab === 'lab'} visited={visited.has('lab')}>
            <div className="space-y-6">
              <PausedBots
                tenantId={tenantId}
                status={status.data}
                wallets={wallets.data.wallets}
                bots={allBots.filter((b) => onTrial(b, strategies))}
                onChanged={reloadBots}
              />
              <Lab tenantId={tenantId} />
            </div>
          </KeptSection>
        ) : null}
      </SwipeSections>
    </Page>
  );
}

/**
 * Agents (ADR 0040): turning it on after the notice, then the Overview of the real money (value,
 * open positions, live bots, wallets, latest movements), the managed wallets with the addresses they
 * may withdraw to and what stops them all, the bots with the catalog of strategies (4-9) and, for the operator, the Lab.
 */
export default function AgentsPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <Agents />
    </Suspense>
  );
}
