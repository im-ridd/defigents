'use client';

import type {
  EarnMechanism,
  EarnResponse,
  PositionsResponse,
  PositionView,
  ProtocolChoice,
  YieldSuggestion,
} from '@defigents/api-contract';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { DailyBars, toBars } from '@/components/daily-bars.tsx';
import { MechanismPanel } from '@/components/earn/earn-parts.tsx';
import { Explore } from '@/components/earn/explore.tsx';
import { IdeaCard, ideaKey } from '@/components/earn/idea-card.tsx';
import { RangePicker, useRangePreference } from '@/components/range-picker.tsx';
import { SwipeSections } from '@/components/swipe-sections.tsx';
import { Alert, Card, Page, SectionTitle, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import {
  bestRateIdea,
  delegationsOf,
  distinctPools,
  MECHANISM_TABS,
  positionsOf,
  type MechanismTab,
} from '@/lib/earn-view.ts';
import { formatDate, formatPercent } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useSelectedWallet } from '@/lib/wallet-scope.ts';

type Tab = 'overview' | EarnMechanism | 'explore';

const earned = (data: EarnResponse, mechanism: EarnMechanism): string | undefined =>
  data.byMechanism.find((m) => m.mechanism === mechanism)?.valueUsd;

const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  ...MECHANISM_TABS.map((t) => ({ value: t.mechanism, label: t.label })),
  // The best pools for a kind of coin, held or not (block 3e-4).
  { value: 'explore', label: 'Explore' },
];

/** "4.1% APR on average", or why there is no rate. */
function averageLine(summary: PositionsResponse['summary'] | undefined, money: Money): string {
  if (!summary) return '';
  if (!summary.apy) return 'No known rate yet';
  const average = `${formatPercent(summary.apy)} APR on average`;
  const partial = Number(summary.ratedUsd) < Number(summary.valueUsd);
  return partial ? `${average} on ${money.format(summary.ratedUsd)}` : average;
}

const plural = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? '' : 's'}`;

const tabOf = (mechanism: EarnMechanism): MechanismTab | undefined =>
  MECHANISM_TABS.find((t) => t.mechanism === mechanism);

/** Each mechanism: what it brought in, how many positions and ideas it has; a click opens its tab. */
function ByMechanism({
  data,
  positions,
  ideas,
  onOpen,
}: Readonly<{
  data: EarnResponse | undefined;
  positions: readonly PositionView[];
  ideas: readonly YieldSuggestion[];
  onOpen: (tab: Tab) => void;
}>): JSX.Element {
  const money = useMoney();
  return (
    <Card title="By mechanism">
      <ul className="text-sm">
        {MECHANISM_TABS.map((t) => {
          const value = data?.byMechanism.find((m) => m.mechanism === t.mechanism)?.valueUsd;
          const working =
            t.mechanism === 'delegation'
              ? delegationsOf(positions, []).length
              : positionsOf(t.mechanism, positions).length;
          const count = ideas.filter((i) => i.mechanism === t.mechanism).length;
          return (
            <li key={t.mechanism} className="border-t border-zinc-800 first:border-t-0">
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
                    <span className="block font-medium text-zinc-200 group-hover:text-zinc-50">{t.label}</span>
                    <span className="block text-xs text-zinc-500">
                      {plural(working, 'position')} · {plural(count, 'idea')}
                    </span>
                  </span>
                </span>
                <span className="tabular-nums text-zinc-100">
                  {value === undefined ? '…' : money.format(value)}
                  <span aria-hidden className="ml-2 text-zinc-600 group-hover:text-zinc-300">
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
function TopIdeas({ ideas }: Readonly<{ ideas: readonly YieldSuggestion[] }>): JSX.Element | null {
  if (ideas.length === 0) return null;
  return (
    <section>
      <SectionTitle
        title="Top ideas"
        hint="The ones that would bring the most in a year. Every idea is in its mechanism's tab."
      />
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {distinctPools(ideas)
          .slice(0, 3)
          .map((s) => (
            <IdeaCard key={ideaKey(s)} suggestion={s} mechanism={tabOf(s.mechanism)} />
          ))}
      </div>
    </section>
  );
}

/** Totals, daily income, each mechanism and the best ideas. */
function Overview({
  data,
  positions,
  ideas,
  onOpen,
}: Readonly<{
  data: EarnResponse | undefined;
  positions: PositionsResponse | undefined;
  ideas: readonly YieldSuggestion[];
  onOpen: (tab: Tab) => void;
}>) {
  const money = useMoney();
  const summary = positions?.summary;
  const top = bestRateIdea(ideas);
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat
          label="In Earn now"
          value={summary ? money.format(summary.valueUsd) : '…'}
          hint={<span className="text-emerald-300">{averageLine(summary, money)}</span>}
        />
        <Stat
          label="Earned"
          value={data ? money.format(data.totalUsd) : '…'}
          hint={data ? `Since ${formatDate(data.from)}` : ''}
        />
        <Stat
          label="Best idea"
          value={top ? `${formatPercent(top.apy)} APR` : '—'}
          hint={
            top
              ? `${top.tokenSymbol ?? top.symbol ?? ''} on ${top.protocolName} · about ${money.format(top.yearlyUsd)} a year`
              : 'None for your coins now'
          }
          onClick={
            top
              ? () => {
                  onOpen(top.mechanism);
                }
              : undefined
          }
        />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card title="Earned per day" className="lg:col-span-2">
          {data ? <DailyBars points={toBars(data.days, data.from, new Date())} /> : <ChartSkeleton short />}
        </Card>
        <ByMechanism data={data} positions={positions?.positions ?? []} ideas={ideas} onOpen={onOpen} />
      </div>
      <TopIdeas ideas={ideas} />
    </div>
  );
}

function Earn(): JSX.Element {
  const { tenant } = useSession();
  const walletId = useSelectedWallet();
  const [range, setRange] = useRangePreference('earn');
  // The tab lives in the address (`/earn?tab=lending`): a link opens it, and coming back to the
  // page finds the tab that was open. It changes at once (a swipe must not wait for a navigation):
  // the address follows with `history.replaceState`, which Next keeps in step with the params.
  const params = useSearchParams();
  const linked: Tab = TABS.find((t) => t.value === params.get('tab'))?.value ?? 'overview';
  const [tab, setShownTab] = useState<Tab>(linked);
  const [seen, setSeen] = useState<Tab>(linked);
  if (linked !== seen) {
    // A link to another tab while the page is open (the coin page's hint).
    setSeen(linked);
    setShownTab(linked);
  }
  const setTab = useCallback((next: Tab) => {
    setShownTab(next);
    const query = new URLSearchParams(window.location.search);
    query.set('tab', next);
    window.history.replaceState(null, '', `?${query.toString()}`);
  }, []);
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
  // Ideas are extra: a failure leaves them out instead of failing the page.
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
  const failure = earn.error ?? positions.error;
  if (failure !== undefined) return <Alert tone="error">{errorMessage(failure)}</Alert>;
  const panel = MECHANISM_TABS.find((t) => t.mechanism === tab);
  return (
    <Page
      title="Earn"
      width="wide"
      description="What your wallets earn, by how they earn it. Income is valued at the price of the day it came in."
      actions={<RangePicker value={range} onChange={setRange} />}
    >
      <SwipeSections label="Section" options={TABS} value={tab} onChange={setTab}>
        {tab === 'overview' ? (
          <Overview
            data={earn.data}
            positions={positions.data}
            ideas={suggestions.data?.suggestions ?? []}
            onOpen={setTab}
          />
        ) : null}
        {panel ? (
          <MechanismPanel
            tab={panel}
            earnedUsd={earn.data ? (earned(earn.data, panel.mechanism) ?? '0') : undefined}
            sources={earn.data?.sources ?? []}
            positions={positions.data?.positions ?? []}
            ideas={{
              suggestions: suggestions.data?.suggestions ?? [],
              preferences: preferences.data?.preferences ?? [],
              onChoose: canEdit ? choose : undefined,
            }}
          />
        ) : null}
        {tab === 'explore' && tenant ? <Explore tenantId={tenant.id} onChoose={canEdit ? choose : undefined} /> : null}
      </SwipeSections>
    </Page>
  );
}

/** Income of all wallets, or of the one picked in the header switcher (`?wallet=<id>`). */
export default function EarnPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <Earn />
    </Suspense>
  );
}
