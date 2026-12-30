import type {
  EarnMechanism,
  EarnResponse,
  PositionsResponse,
  YieldSuggestion,
  YieldSuggestionsResponse,
} from '@defigents/api-contract';
import type { JSX } from 'react';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { DailyBars, toBars } from '@/components/daily-bars.tsx';
import { PoolRows } from '@/components/earn/pool-rows.tsx';
import { cameIn, countLabel } from '@/components/earn/positions.tsx';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { SplitLine, type SplitPart } from '@/components/split-bar.tsx';
import { cn, Columns, Section, Stat, TextButton } from '@/components/ui.tsx';
import { bestRateIdea, distinctPools, MECHANISM_TABS, workingUsd, type MechanismTab } from '@/lib/earn-view.ts';
import { formatDate, formatPercent, plural } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { rewardsOf } from '@/lib/position-view.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

/** An answer of the API, undefined until there is a workspace to ask for. */
type Request<T> = ApiData<T | undefined>;

/** "7.96% a year on average, on $452.26", or why there is no rate. */
function averageLine(summary: PositionsResponse['summary'] | undefined, money: Money): string {
  if (!summary) return '';
  if (!summary.apy) return 'No known rate yet';
  const average = `${formatPercent(summary.apy)} a year on average`;
  const partial = Number(summary.ratedUsd) < Number(summary.valueUsd);
  return partial ? `${average}, on ${money.format(summary.ratedUsd)}` : average;
}

/** What the best idea is, or why there is none. */
function bestIdeaHint(ideas: Request<YieldSuggestionsResponse>, money: Money): string {
  if (ideas.data === undefined) return '';
  const top = bestRateIdea(ideas.data.suggestions);
  if (!top) return 'None for your coins now';
  return `${top.tokenSymbol ?? top.symbol ?? ''} on ${top.protocolName} · ≈\u00A0${money.format(top.yearlyUsd)} a year`;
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
      bare
      label="Best idea"
      value={top ? formatPercent(top.apy) : none}
      hint={bestIdeaHint(ideas, money)}
      onClick={top ? onIdeas : undefined}
    />
  );
}

/** What is waiting to be collected; a click shows where. */
function ToClaim({
  positions,
  onPositions,
}: Readonly<{ positions: Request<PositionsResponse>; onPositions: () => void }>): JSX.Element {
  const money = useMoney();
  const rewards = rewardsOf(positions.data?.positions ?? []);
  const count = rewards.length === 0 ? 'None now' : plural(rewards.length, 'reward');
  const usd = rewards.reduce((sum, r) => sum + Number(r.valueUsd ?? '0'), 0);
  return (
    <Stat
      bare
      label="Rewards to claim"
      value={positions.data === undefined ? noFigure(positions) : money.format(String(usd))}
      hint={positions.data === undefined ? '' : count}
      onClick={rewards.length > 0 ? onPositions : undefined}
    />
  );
}

/** The total large, then what it earned, what it could earn and what is left to claim. */
function Totals({
  earn,
  positions,
  ideas,
  onIdeas,
  onPositions,
}: Readonly<{
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  ideas: Request<YieldSuggestionsResponse>;
  onIdeas: () => void;
  onPositions: () => void;
}>): JSX.Element {
  const money = useMoney();
  const { data } = earn;
  const summary = positions.data?.summary;
  return (
    <div className="grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:items-end">
      <div className="min-w-0">
        <p className="text-sm text-sub">In Earn now</p>
        <p className={cn('mt-1 text-ink', BIG_FIGURE)}>
          {summary ? <Figure amount={money.convert(summary.valueUsd)} money={money} /> : noFigure(positions)}
        </p>
        <p className="mt-2 min-h-5 text-sm text-sub">{averageLine(summary, money)}</p>
      </div>
      <div className="grid grid-cols-2 items-start gap-x-8 gap-y-5 sm:grid-cols-3">
        <Stat
          bare
          label="Earned"
          value={
            data ? (
              <span className={Number(data.totalUsd) > 0 ? 'text-gain' : ''}>{cameIn(data.totalUsd, money)}</span>
            ) : (
              noFigure(earn)
            )
          }
          hint={data ? `Since ${formatDate(data.from)}` : ''}
        />
        <BestIdea ideas={ideas} onIdeas={onIdeas} />
        <ToClaim positions={positions} onPositions={onPositions} />
      </div>
    </div>
  );
}

/** The bars' place while they load, or when they could not (the line at the top says why). */
function NoBars({ earn }: Readonly<{ earn: Request<EarnResponse> }>): JSX.Element {
  if (earn.error === undefined) return <ChartSkeleton size="short" />;
  return <p className="py-12 text-center text-sm text-mute">—</p>;
}

/** The pieces of Earn, each type with its share of what is at work. */
function partsOf(positions: PositionsResponse): SplitPart[] {
  const parts = MECHANISM_TABS.map((t) => ({
    tab: t,
    usd: Math.max(0, workingUsd(t.mechanism, positions.positions)),
  }));
  const whole = parts.reduce((sum, p) => sum + p.usd, 0);
  return parts.map(({ tab, usd }) => ({
    key: tab.mechanism,
    label: tab.label,
    valueUsd: usd,
    share: whole > 0 ? (usd / whole) * 100 : 0,
    fill: tab.accent,
  }));
}

/** One type: how many positions, what they are worth and what they brought in; a click shows them. */
function TypeRow({
  tab,
  earn,
  positions,
  onOpen,
}: Readonly<{
  tab: MechanismTab;
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  onOpen: () => void;
}>): JSX.Element {
  const money = useMoney();
  const own = positions.data?.positions;
  const earned = earn.data?.byMechanism.find((m) => m.mechanism === tab.mechanism)?.valueUsd;
  const came = earned !== undefined && Number(earned) > 0;
  const nothing = earned === undefined ? noFigure(earn) : 'Nothing in the period';
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group flex w-full items-center gap-3 rounded-lg py-3 text-left text-sm"
      >
        <span aria-hidden className={cn('size-2.5 shrink-0 rounded-sm', tab.accent)} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink group-hover:text-accent">{tab.label}</span>
          <span className="block text-xs text-mute">
            {own === undefined ? noFigure(positions) : countLabel(tab.mechanism, own)}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block text-ink">
            {own === undefined ? noFigure(positions) : money.format(String(workingUsd(tab.mechanism, own)))}
          </span>
          <span className={cn('block text-xs', came ? 'text-gain' : 'text-mute')}>
            {came ? cameIn(earned, money) : nothing}
          </span>
        </span>
        <span aria-hidden className="text-mute group-hover:text-sub">
          ›
        </span>
      </button>
    </li>
  );
}

/** What is at work, split by how it earns. */
function ByType({
  earn,
  positions,
  onOpen,
}: Readonly<{
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  onOpen: (mechanism: EarnMechanism) => void;
}>): JSX.Element {
  return (
    <Section title="By type">
      {positions.data ? <SplitLine label="By type" parts={partsOf(positions.data)} /> : null}
      <ul className="mt-1 divide-y divide-line">
        {MECHANISM_TABS.map((t) => (
          <TypeRow
            key={t.mechanism}
            tab={t}
            earn={earn}
            positions={positions}
            onOpen={() => {
              onOpen(t.mechanism);
            }}
          />
        ))}
      </ul>
    </Section>
  );
}

/** The three ideas that would bring the most in a year, whatever their type. */
function TopIdeas({
  ideas,
  onAll,
}: Readonly<{ ideas: readonly YieldSuggestion[]; onAll: () => void }>): JSX.Element | null {
  if (ideas.length === 0) return null;
  return (
    <Section
      title="Top ideas"
      hint="The ones that would bring the most in a year. Information, not advice."
      actions={<TextButton onClick={onAll}>All ideas</TextButton>}
    >
      <PoolRows pools={distinctPools(ideas).slice(0, 3)} />
    </Section>
  );
}

/** Totals, daily income, each type and the best ideas. */
export function Overview({
  earn,
  positions,
  ideas,
  period,
  onOpen,
  onPositions,
  onIdeas,
}: Readonly<{
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  ideas: Request<YieldSuggestionsResponse>;
  period: JSX.Element;
  /** Shows the positions of a type. */
  onOpen: (mechanism: EarnMechanism) => void;
  onPositions: () => void;
  onIdeas: () => void;
}>): JSX.Element {
  const { data } = earn;
  const bars = data && toBars(data.days, data.from, new Date());
  const monthly = bars?.[0]?.label.length === 7;
  return (
    <div className="space-y-10">
      <RefreshError requests={[earn, positions, ideas]} />
      <Totals earn={earn} positions={positions} ideas={ideas} onIdeas={onIdeas} onPositions={onPositions} />
      <Columns side={<ByType earn={earn} positions={positions} onOpen={onOpen} />}>
        <Section title={monthly ? 'Earned per month' : 'Earned per day'}>
          {bars ? <DailyBars points={bars} /> : <NoBars earn={earn} />}
          {period}
          <p className="mt-3 text-xs text-mute">Valued at the price of the day it came in.</p>
        </Section>
      </Columns>
      <TopIdeas ideas={ideas.data?.suggestions ?? []} onAll={onIdeas} />
    </div>
  );
}
