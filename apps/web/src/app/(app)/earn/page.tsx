'use client';

import type { ProtocolChoice } from '@defigents/api-contract';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { AirdropsSection, CuratorLinks } from '@/components/airdrops/airdrops-section.tsx';
import { Explore } from '@/components/earn/explore.tsx';
import { YieldSuggestions } from '@/components/earn/ideas.tsx';
import { Overview } from '@/components/earn/overview.tsx';
import { PhoneEarn } from '@/components/earn/phone.tsx';
import { Positions } from '@/components/earn/positions.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { RangePicker, UNDER_CHART, useRangePreference } from '@/components/range-picker.tsx';
import { SwipeSections } from '@/components/swipe-sections.tsx';
import { Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { EARN_TABS, earnPlace, earnQuery, type EarnPlace, type PositionFilter } from '@/lib/earn-view.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useWide } from '@/lib/use-wide.ts';
import { useSelectedWallet, walletHref } from '@/lib/wallet-scope.ts';

type Tenant = NonNullable<ReturnType<typeof useSession>['tenant']>;
type EarnRange = ReturnType<typeof useRangePreference>[0];

const placeKey = ({ tab, filter }: EarnPlace): string => `${tab}|${filter}`;

/**
 * The tab and its filter live in the address (`/earn?tab=positions&type=lending`): a link opens them, and
 * coming back to the page finds them. They change at once (a swipe must not wait for a navigation): the address
 * follows with `history.replaceState`, which Next keeps in step with the params.
 */
function useEarnPlace(): [EarnPlace, (next: EarnPlace) => void] {
  const params = useSearchParams();
  const linked = earnPlace(params);
  const linkedKey = placeKey(linked);
  const [place, setShownPlace] = useState<EarnPlace>(linked);
  const [seen, setSeen] = useState(linkedKey);
  if (linkedKey !== seen) {
    // A link to another place while the page is open (the coin page's hint).
    setSeen(linkedKey);
    setShownPlace(linked);
  }
  const go = useCallback((next: EarnPlace) => {
    setShownPlace(next);
    window.history.replaceState(null, '', `?${earnQuery(window.location.search, next)}`);
  }, []);
  return [place, go];
}

/** What the tabs about the wallets show: income, positions, ideas and the protocols chosen or avoided. */
function useEarnData(tenant: Tenant | undefined, range: EarnRange) {
  const walletId = useSelectedWallet();
  const load = useCallback(
    () => (tenant ? api.earn(tenant.id, { walletId, range }) : Promise.resolve(undefined)),
    [tenant, walletId, range],
  );
  const earn = useApiData(load, cacheKey('earn', tenant?.id, walletId, range));
  const loadPositions = useCallback(
    () => (tenant ? api.positions(tenant.id, { walletId }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const positions = useApiData(loadPositions, cacheKey('positions', tenant?.id, walletId));
  const loadSuggestions = useCallback(
    () => (tenant ? api.yieldSuggestions(tenant.id, { walletId }) : Promise.resolve(undefined)),
    [tenant, walletId],
  );
  const suggestions = useApiData(loadSuggestions, cacheKey('yield-suggestions', tenant?.id, walletId));
  const loadPreferences = useCallback(
    () => (tenant ? api.protocolPreferences(tenant.id) : Promise.resolve(undefined)),
    [tenant],
  );
  const preferences = useApiData(loadPreferences, cacheKey('protocol-preferences', tenant?.id));
  const reloadSuggestions = suggestions.reload;
  const reloadPreferences = preferences.reload;
  const choose = useCallback(
    async (protocol: string, choice: ProtocolChoice | null): Promise<void> => {
      if (!tenant) return;
      await (choice === null
        ? api.removeProtocolPreference(tenant.id, protocol)
        : api.setProtocolPreference(tenant.id, protocol, choice));
      await Promise.all([reloadSuggestions(), reloadPreferences()]);
    },
    [tenant, reloadSuggestions, reloadPreferences],
  );
  const canEdit = tenant?.role === 'owner' || tenant?.role === 'admin';
  return {
    earn,
    positions,
    suggestions,
    preferences,
    choose: canEdit ? choose : undefined,
  };
}

/** Where the coins held could earn, then any other pool. */
function Ideas({
  data: { suggestions, preferences, choose },
  tenantId,
}: Readonly<{ data: ReturnType<typeof useEarnData>; tenantId: string | undefined }>): JSX.Element {
  return (
    <div className="space-y-12">
      <RefreshError requests={[suggestions, preferences]} />
      {suggestions.data === undefined ? null : (
        <YieldSuggestions
          suggestions={suggestions.data.suggestions}
          preferences={preferences.data?.preferences ?? []}
          onChoose={choose}
        />
      )}
      {tenantId === undefined ? null : <Explore tenantId={tenantId} onChoose={choose} />}
    </div>
  );
}

/** The tabs about the wallets: overview, positions, ideas. */
function WalletTab({
  place: { tab, filter },
  go,
  data,
  tenantId,
  period,
}: Readonly<{
  place: EarnPlace;
  go: (next: EarnPlace) => void;
  data: ReturnType<typeof useEarnData>;
  tenantId: string | undefined;
  /** What chooses the period of the income. */
  period: (className: string) => JSX.Element;
}>): JSX.Element {
  const { earn, positions, suggestions } = data;
  const setFilter = (next: PositionFilter): void => {
    go({ tab: 'positions', filter: next });
  };
  if (tab === 'positions') {
    return (
      <Positions filter={filter} onFilter={setFilter} earn={earn} positions={positions} period={period('w-fit')} />
    );
  }
  if (tab === 'ideas') return <Ideas data={data} tenantId={tenantId} />;
  return (
    <Overview
      earn={earn}
      positions={positions}
      ideas={suggestions}
      period={period(UNDER_CHART)}
      onOpen={setFilter}
      onPositions={() => {
        setFilter('all');
      }}
      onIdeas={() => {
        go({ tab: 'ideas', filter });
      }}
    />
  );
}

interface EarnProps {
  readonly place: EarnPlace;
  readonly go: (next: EarnPlace) => void;
  readonly data: ReturnType<typeof useEarnData>;
  readonly tenantId: string | undefined;
  readonly period: (className: string) => JSX.Element;
  /** The curator's buttons, on the airdrops. */
  readonly curator: JSX.Element | undefined;
}

/** Beside the side menu, which holds the tabs. */
function WideEarn({ place, go, data, tenantId, period, curator }: EarnProps): JSX.Element {
  return (
    <Page title="Earn" width="full" actions={curator}>
      <SwipeSections
        label="Section"
        options={EARN_TABS}
        value={place.tab}
        onChange={(tab) => {
          go({ tab, filter: place.filter });
        }}
      >
        {place.tab === 'airdrops' ? (
          <AirdropsSection />
        ) : (
          <WalletTab place={place} go={go} data={data} tenantId={tenantId} period={period} />
        )}
      </SwipeSections>
    </Page>
  );
}

/** Without tabs: one page, and the ideas and the airdrops as pages of their own that lead back to it. */
function NarrowEarn({ place, data, tenantId, period, curator }: Omit<EarnProps, 'go'>): JSX.Element {
  const back = { href: walletHref(useSelectedWallet(), '/earn'), label: 'Earn' };
  if (place.tab === 'ideas') {
    return (
      <Page back={back} title="Ideas" width="full">
        <Ideas data={data} tenantId={tenantId} />
      </Page>
    );
  }
  if (place.tab === 'airdrops') {
    return (
      <Page back={back} title="Airdrops" width="full" actions={curator}>
        <AirdropsSection />
      </Page>
    );
  }
  return (
    <Page title="Earn" width="full">
      <PhoneEarn
        earn={data.earn}
        positions={data.positions}
        ideas={data.suggestions}
        period={period(UNDER_CHART)}
        linked={place.filter}
        tenantId={tenantId}
      />
    </Page>
  );
}

function Earn(): JSX.Element {
  const { me, tenant } = useSession();
  const [range, setRange] = useRangePreference('earn');
  const [place, go] = useEarnPlace();
  const data = useEarnData(tenant, range);
  const wide = useWide();
  const shared = {
    place,
    data,
    tenantId: tenant?.id,
    period: (className: string) => <RangePicker value={range} onChange={setRange} className={className} />,
    curator: place.tab === 'airdrops' && me.operator ? <CuratorLinks /> : undefined,
  };
  return wide ? <WideEarn {...shared} go={go} /> : <NarrowEarn {...shared} />;
}

/** Income of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function EarnPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <Earn />
    </Suspense>
  );
}
