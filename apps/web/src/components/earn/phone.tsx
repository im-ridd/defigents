import type { EarnMechanism, EarnResponse, PositionsResponse, YieldSuggestionsResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { CutList } from '@/components/earn/cut-list.tsx';
import { averageLine, Earned, partsOf } from '@/components/earn/overview.tsx';
import {
  cameIn,
  countLabel,
  hasRows,
  IncomeRow,
  RewardRow,
  SmallToggle,
  TypeRows,
} from '@/components/earn/type-parts.tsx';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { InPageLink } from '@/components/in-page-link.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { SplitLine } from '@/components/split-bar.tsx';
import { cn, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { relativeDay, sectionsOf } from '@/lib/airdrops.ts';
import {
  bestRateIdea,
  isSmall,
  MECHANISM_TABS,
  positionsOf,
  sourcesOf,
  workingUsd,
  type MechanismTab,
  type PositionFilter,
} from '@/lib/earn-view.ts';
import { waitingAirdrops } from '@/lib/farming.ts';
import { formatPercent, plural } from '@/lib/format.ts';
import { incomeKey } from '@/lib/income.ts';
import { useMoney } from '@/lib/money.tsx';
import { loansToWatch, rewardsOf } from '@/lib/position-view.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { earnHref, useSelectedWallet } from '@/lib/wallet-scope.ts';

type Request<T> = ApiData<T | undefined>;

function Arrow({ open }: Readonly<{ open: boolean }>): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={cn('size-3 shrink-0 text-mute transition', open && 'rotate-180')}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

/** What is waiting to be collected in one line, its rewards under it once opened; nothing when there are none. */
function ToClaim({ positions }: Readonly<{ positions: PositionsResponse | undefined }>): JSX.Element | null {
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const rewards = rewardsOf(positions?.positions ?? []);
  if (rewards.length === 0) return null;
  const usd = rewards.reduce((sum, r) => sum + Number(r.valueUsd ?? '0'), 0);
  return (
    <div className="rounded-2xl bg-raised px-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex w-full items-center justify-between gap-4 py-3 text-left text-sm"
      >
        <span>
          <span className="block font-medium tabular-nums text-ink">{money.format(String(usd))} to claim</span>
          <span className="block text-xs text-mute">{plural(rewards.length, 'reward')}</span>
        </span>
        <span className="font-medium text-accent">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open ? (
        <div className="border-t border-line pb-3">
          <CutList items={rewards} render={(r) => <RewardRow key={r.key} reward={r} />} />
        </div>
      ) : null}
    </div>
  );
}

interface TypeProps {
  readonly tab: MechanismTab;
  readonly earn: Request<EarnResponse>;
  readonly positions: Request<PositionsResponse>;
  /** Also the positions worth next to nothing. */
  readonly small: boolean;
}

/** What a type holds, then what it brought in during the period. */
function TypeDetails({ tab, earn, positions, small }: TypeProps): JSX.Element {
  const own = positions.data?.positions ?? [];
  const sources = earn.data?.sources ?? [];
  const income = sourcesOf(tab.mechanism, sources);
  return (
    <div className="ml-1 space-y-5 border-l border-line pb-4 pl-4">
      <TypeRows tab={tab} positions={own} sources={sources} small={small} />
      {income.length === 0 ? null : (
        <div>
          <h3 className="text-sm font-medium text-ink">Income in the period</h3>
          <p className="text-xs text-mute">At the price of the day it came in.</p>
          <CutList items={income} render={(s) => <IncomeRow key={incomeKey(s)} source={s} />} />
        </div>
      )}
    </div>
  );
}

/** The name of a type with how many positions it has, and the loans that ask for attention. */
function TypeName({ tab, positions }: Pick<TypeProps, 'tab' | 'positions'>): JSX.Element {
  const own = positions.data?.positions;
  const watch = tab.mechanism === 'lending' ? loansToWatch(own ?? []) : 0;
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium text-ink">{tab.label}</span>
      <span className="block text-xs text-mute">
        {own === undefined ? noFigure(positions) : countLabel(tab.mechanism, own)}
        {watch > 0 ? <span className="text-warn"> · {plural(watch, 'loan')} to watch</span> : null}
      </span>
    </span>
  );
}

/** One way of earning: what it is worth and brought in; it opens in place, unless it has nothing to show. */
function TypeRow({ linked, ...props }: TypeProps & Readonly<{ linked: boolean }>): JSX.Element {
  const { tab, earn, positions, small } = props;
  const money = useMoney();
  const [open, setOpen] = useState(linked);
  const row = useRef<HTMLLIElement>(null);
  const own = positions.data?.positions;
  const loaded = own !== undefined;
  // A link to this type goes to it, once there is a page to scroll.
  useEffect(() => {
    if (linked && loaded) row.current?.scrollIntoView({ block: 'center' });
  }, [linked, loaded]);
  const sources = earn.data?.sources ?? [];
  const full = hasRows({ tab, positions: own ?? [], sources, small }) || sourcesOf(tab.mechanism, sources).length > 0;
  const earned = earn.data?.byMechanism.find((m) => m.mechanism === tab.mechanism)?.valueUsd;
  const came = earned !== undefined && Number(earned) > 0;
  const nothing = earned === undefined ? noFigure(earn) : 'Nothing in the period';
  return (
    <li ref={row}>
      <button
        type="button"
        disabled={!full}
        aria-expanded={open && full}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex w-full items-center gap-3 py-3 text-left text-sm"
      >
        <span aria-hidden className={cn('size-2.5 shrink-0 rounded-sm', tab.accent)} />
        <TypeName tab={tab} positions={positions} />
        <span className="shrink-0 text-right tabular-nums">
          <span className="block text-ink">
            {own === undefined ? noFigure(positions) : money.format(String(workingUsd(tab.mechanism, own)))}
          </span>
          <span className={cn('block text-xs', came ? 'text-gain' : 'text-mute')}>
            {came ? cameIn(earned, money) : nothing}
          </span>
        </span>
        {full ? <Arrow open={open} /> : <span aria-hidden className="size-3 shrink-0" />}
      </button>
      {open && full ? <TypeDetails {...props} /> : null}
    </li>
  );
}

/** Everything at work, by how it earns. */
function WhatYouHave({
  earn,
  positions,
  linked,
}: Pick<TypeProps, 'earn' | 'positions'> & Readonly<{ linked: PositionFilter }>): JSX.Element {
  const [small, setSmall] = useState(false);
  const own = positions.data?.positions ?? [];
  const crumbs = MECHANISM_TABS.flatMap((t) => positionsOf(t.mechanism, own)).filter(isSmall).length;
  const row = (tab: MechanismTab): JSX.Element => {
    const here = tab.mechanism === linked;
    // The key: a link to a type opens it also when the page is already there.
    const key = `${tab.mechanism}|${String(here)}`;
    return <TypeRow key={key} tab={tab} earn={earn} positions={positions} small={small} linked={here} />;
  };
  return (
    <Section title="What you have">
      {positions.data ? <SplitLine label="What you have" parts={partsOf(positions.data)} /> : null}
      <ul className="mt-1 mb-3 divide-y divide-line">{MECHANISM_TABS.map(row)}</ul>
      <SmallToggle
        count={crumbs}
        shown={small}
        onToggle={() => {
          setSmall(!small);
        }}
      />
    </Section>
  );
}

const DOOR_ICONS = {
  ideas: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z'],
  airdrops: ['M3 11a9 8 0 0 1 18 0z', 'M3 11l9 9 9-9', 'M9 11l3 9 3-9', 'M12 20v1'],
} as const;

/** The way to a page of Earn: its name and the one thing worth knowing before opening it. */
function Door({
  to,
  title,
  children,
}: Readonly<{ to: keyof typeof DOOR_ICONS; title: string; children: string }>): JSX.Element {
  const wallet = useSelectedWallet();
  return (
    <InPageLink
      href={earnHref(to, wallet)}
      prefetch={false}
      className="flex items-center gap-3 rounded-2xl bg-raised p-4 text-sm active:bg-strong"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-strong text-accent">
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {DOOR_ICONS[to].map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-ink">{title}</span>
        <span className="line-clamp-2 text-xs text-sub">{children}</span>
      </span>
      <span aria-hidden className="text-mute">
        ›
      </span>
    </InPageLink>
  );
}

function ideasLine(ideas: Request<YieldSuggestionsResponse>): string {
  if (ideas.data === undefined) return noFigure(ideas);
  const top = bestRateIdea(ideas.data.suggestions);
  if (!top) return 'None for your coins now';
  return `Up to ${formatPercent(top.apy)} a year · ${top.tokenSymbol ?? top.symbol ?? ''} on ${top.protocolName}`;
}

/** "4 things to do · TxFlow: Season 1 ends in 4 days". */
function useAirdropsLine(tenantId: string | undefined): string {
  const loadCards = useCallback(() => (tenantId ? api.airdrops(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const cards = useApiData(loadCards, cacheKey('airdrops', tenantId));
  const loadAlerts = useCallback(
    () => (tenantId ? api.airdropAlerts(tenantId) : Promise.resolve(undefined)),
    [tenantId],
  );
  const alerts = useApiData(loadAlerts, cacheKey('airdrop-alerts', tenantId));
  const [now] = useState(() => new Date());
  if (cards.data === undefined) return noFigure(cards);
  const { count, nearest } = waitingAirdrops(sectionsOf(cards.data.projects).mine, alerts.data, now);
  if (count === 0) return 'Nothing to do now';
  const what = `${plural(count, 'thing')} to do`;
  return nearest === null ? what : `${what} · ${nearest.name}: ${nearest.what} ${relativeDay(nearest.date, now)}`;
}

function EarnMore({
  ideas,
  tenantId,
}: Readonly<{ ideas: Request<YieldSuggestionsResponse>; tenantId: string | undefined }>): JSX.Element {
  const airdrops = useAirdropsLine(tenantId);
  return (
    <Section title="Earn more">
      <div className="grid gap-3 sm:grid-cols-2">
        <Door to="ideas" title="Ideas for your coins">
          {ideasLine(ideas)}
        </Door>
        <Door to="airdrops" title="Airdrops">
          {airdrops}
        </Door>
      </div>
    </Section>
  );
}

/**
 * Earn where the side menu does not fit: one page without tabs. What is at work and what it brought in, each
 * type opening in place, then the ways to the ideas and the airdrops, pages of their own.
 */
export function PhoneEarn({
  earn,
  positions,
  ideas,
  period,
  linked,
  tenantId,
}: Readonly<{
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  ideas: Request<YieldSuggestionsResponse>;
  /** What chooses the period of the income. */
  period: JSX.Element;
  /** The type the address asks for, opened from the start. */
  linked: 'all' | EarnMechanism;
  tenantId: string | undefined;
}>): JSX.Element {
  const money = useMoney();
  const summary = positions.data?.summary;
  return (
    <div className="space-y-10">
      <div className="space-y-6">
        <RefreshError requests={[earn, positions, ideas]} />
        <div>
          <p className="text-sm text-sub">In Earn now</p>
          <p className={cn('mt-1 text-ink', BIG_FIGURE)}>
            {summary ? <Figure amount={money.convert(summary.valueUsd)} money={money} /> : noFigure(positions)}
          </p>
          <p className="mt-2 min-h-5 text-sm text-sub">{averageLine(summary, money)}</p>
        </div>
        <Earned earn={earn} period={period} total />
        <ToClaim positions={positions.data} />
      </div>
      <WhatYouHave earn={earn} positions={positions} linked={linked} />
      <EarnMore ideas={ideas} tenantId={tenantId} />
    </div>
  );
}
