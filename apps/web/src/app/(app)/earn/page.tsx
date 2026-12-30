'use client';

import type {
  EarnMechanism,
  EarnResponse,
  PositionsResponse,
  ProtocolChoice,
  YieldSuggestion,
  YieldSuggestionsResponse,
} from '@defigents/api-contract';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { AirdropsSection } from '@/components/airdrops/airdrops-section.tsx';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { DailyBars, toBars } from '@/components/daily-bars.tsx';
import { Positions } from '@/components/earn/earn-parts.tsx';
import { Explore } from '@/components/earn/explore.tsx';
import { IdeaCard, ideaKey } from '@/components/earn/idea-card.tsx';
import { YieldSuggestions } from '@/components/earn/yield-suggestions.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { RangePicker, UNDER_CHART, useRangePreference } from '@/components/range-picker.tsx';
import { SwipeSections } from '@/components/swipe-sections.tsx';
import { Button, Card, Page, SectionTitle, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import {
  bestRateIdea,
  distinctPools,
  EARN_TABS,
  earnPlace,
  earnQuery,
  MECHANISM_TABS,
  mechanismTab,
  workingCount,
  type EarnPlace,
  type PositionFilter,
} from '@/lib/earn-view.ts';
import { formatDate, formatPercent } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

/** "4.1% APR on average", or why there is no rate. */
function averageLine(summary: PositionsResponse['summary'] | undefined, money: Money): string {
  if (!summary) return '';
  if (!summary.apy) return 'No known rate yet';
  const average = `${formatPercent(summary.apy)} APR on average`;
  const partial = Number(summary.ratedUsd) < Number(summary.valueUsd);
  return partial ? `${average} on ${money.format(summary.ratedUsd)}` : average;
}

/** An answer of the API, undefined until there is a workspace to ask for. */
type Request<T> = ApiData<T | undefined>;

const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? '' : 's'}`;

/** Each mechanism: what it brought in and how many positions it has; a click shows them. */
function ByMechanism({
  earn,
  positions,
  onOpen,
}: Readonly<{
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  onOpen: (mechanism: EarnMechanism) => void;
}>): JSX.Element {
  const money = useMoney();
  return (
    <Card title="By mechanism">
      <ul className="text-sm">
        {MECHANISM_TABS.map((t) => {
          const value = earn.data?.byMechanism.find((m) => m.mechanism === t.mechanism)?.valueUsd;
          return (
            <li key={t.mechanism} className="border-t border-line first:border-t-0">
              <button
                type="button"
                onClick={() => {
                  onOpen(t.mechanism);
                }}
                className="group flex w-full items-center justify-between gap-4 py-3 text-left"
              >
                <span className="flex items-center gap-3">
                  <span aria-hidden className={`size-2.5 rounded-full ${t.accent}`} />
                  <span>
                    <span className="block font-medium text-ink">{t.label}</span>
                    <span className="block text-xs text-mute">
                      {positions.data === undefined
                        ? noFigure(positions)
                        : plural(workingCount(t.mechanism, positions.data.positions), 'position')}
                    </span>
                  </span>
                </span>
                <span className="tabular-nums text-ink">
                  {value === undefined ? noFigure(earn) : money.format(value)}
                  <span aria-hidden className="ml-2 text-mute group-hover:text-sub">
                    ›
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** The three ideas that would bring the most in a year, whatever their mechanism. */
function TopIdeas({
  ideas,
  onAll,
}: Readonly<{ ideas: readonly YieldSuggestion[]; onAll: () => void }>): JSX.Element | null {
  if (ideas.length === 0) return null;
  return (
    <section>
      <SectionTitle
        title="Top ideas"
        hint="The ones that would bring the most in a year."
        actions={
          <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={onAll}>
            All ideas
          </Button>
        }
      />
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {distinctPools(ideas)
          .slice(0, 3)
          .map((s) => (
            <IdeaCard key={ideaKey(s)} suggestion={s} mechanism={mechanismTab(s.mechanism)} />
          ))}
      </div>
    </section>
  );
}

/** What the best idea is, or why there is none. */
function bestIdeaHint(ideas: Request<YieldSuggestionsResponse>, money: Money): string {
  if (ideas.data === undefined) return '';
  const top = bestRateIdea(ideas.data.suggestions);
  if (!top) return 'None for your coins now';
  return `${top.tokenSymbol ?? top.symbol ?? ''} on ${top.protocolName} · about ${money.format(top.yearlyUsd)} a year`;
}

function BestIdea({
  ideas,
  onIdeas,
}: Readonly<{ ideas: Request<YieldSuggestionsResponse>; onIdeas: () => void }>): JSX.Element {
  const money = useMoney();
  const top = ideas.data && bestRateIdea(ideas.data.suggestions);
  const none = ideas.data === undefined ? noFigure(ideas) : '—';
  return (
    <Stat
      label="Best idea"
      value={top ? `${formatPercent(top.apy)} APR` : none}
      hint={bestIdeaHint(ideas, money)}
      onClick={top ? onIdeas : undefined}
    />
  );
}

/** Totals, daily income, each mechanism and the best ideas. */
function Overview({
  earn,
  positions,
  ideas,
  period,
  onOpen,
  onIdeas,
}: Readonly<{
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  ideas: Request<YieldSuggestionsResponse>;
  period: JSX.Element;
  /** Shows the positions of a mechanism. */
  onOpen: (mechanism: EarnMechanism) => void;
  onIdeas: () => void;
}>) {
  const money = useMoney();
  const { data } = earn;
  const summary = positions.data?.summary;
  return (
    <div className="space-y-8">
      <RefreshError requests={[earn, positions, ideas]} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat
          label="In Earn now"
          value={summary ? money.format(summary.valueUsd) : noFigure(positions)}
          hint={<span className="text-gain">{averageLine(summary, money)}</span>}
        />
        <Stat
          label="Earned"
          value={data ? money.format(data.totalUsd) : noFigure(earn)}
          hint={data ? `Since ${formatDate(data.from)}` : ''}
        />
        <BestIdea ideas={ideas} onIdeas={onIdeas} />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Earned per day" className="lg:col-span-2">
          {data ? <DailyBars points={toBars(data.days, data.from, new Date())} /> : <NoBars earn={earn} />}
          {period}
        </Card>
        <ByMechanism earn={earn} positions={positions} onOpen={onOpen} />
      </div>
      <TopIdeas ideas={ideas.data?.suggestions ?? []} onAll={onIdeas} />
    </div>
  );
}

/** The bars' place while they load, or when they could not (the line at the top says why). */
function NoBars({ earn }: Readonly<{ earn: Request<EarnResponse> }>): JSX.Element {
  if (earn.error === undefined) return <ChartSkeleton size="short" />;
  return <p className="py-12 text-center text-sm text-mute">—</p>;
}

type Tenant = NonNullable<ReturnType<typeof useSession>['tenant']>;
type EarnRange = ReturnType<typeof useRangePreference>[0];

const placeKey = ({ tab, filter }: EarnPlace): string => `${tab}|${filter}`;

const EARN_INTRO = 'What your wallets earn, by how they earn it. Income is valued at the price of the day it came in.';
const AIRDROPS_INTRO = 'What you farm, and the opportunities picked from a curated channel.';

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
  const { earn, positions, suggestions, preferences, choose } = data;
  const setFilter = (next: PositionFilter): void => {
    go({ tab: 'positions', filter: next });
  };
  if (tab === 'positions') {
    return (
      <Positions filter={filter} onFilter={setFilter} earn={earn} positions={positions} period={period('w-fit')} />
    );
  }
  if (tab === 'ideas') {
    return (
      <div className="space-y-8">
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
  return (
    <Overview
      earn={earn}
      positions={positions}
      ideas={suggestions}
      period={period(UNDER_CHART)}
      onOpen={setFilter}
      onIdeas={() => {
        go({ tab: 'ideas', filter });
      }}
    />
  );
}

function Earn(): JSX.Element {
  const { tenant } = useSession();
  const [range, setRange] = useRangePreference('earn');
  const [place, go] = useEarnPlace();
  const data = useEarnData(tenant, range);
  const airdrops = place.tab === 'airdrops';
  return (
    <Page title="Earn" width="full" description={airdrops ? AIRDROPS_INTRO : EARN_INTRO}>
      <SwipeSections
        label="Section"
        options={EARN_TABS}
        value={place.tab}
        onChange={(tab) => {
          go({ tab, filter: place.filter });
        }}
      >
        {airdrops ? (
          <AirdropsSection />
        ) : (
          <WalletTab
            place={place}
            go={go}
            data={data}
            tenantId={tenant?.id}
            period={(className) => <RangePicker value={range} onChange={setRange} className={className} />}
          />
        )}
      </SwipeSections>
    </Page>
  );
}

/** Income of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function EarnPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <Earn />
    </Suspense>
  );
}
