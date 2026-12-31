import type { EarnResponse, EarnSource, PositionsResponse, PositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { CutList } from '@/components/cut-list.tsx';
import {
  cameIn,
  countLabel,
  hasRows,
  heldLine,
  IncomeRow,
  RewardRow,
  SmallToggle,
  TypeRows,
} from '@/components/earn/type-parts.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { FilterTabs } from '@/components/swipe-sections.tsx';
import { Columns, Empty, Section, Stat, WorkArea } from '@/components/ui.tsx';
import {
  isSmall,
  MECHANISM_TABS,
  positionsOf,
  sourcesOf,
  workingCount,
  workingUsd,
  type MechanismTab,
  type PositionFilter,
} from '@/lib/earn-view.ts';
import { formatPercent } from '@/lib/format.ts';
import { incomeKey } from '@/lib/income.ts';
import { useMoney } from '@/lib/money.tsx';
import { healthTone, rewardsOf, weakestLoan, type Reward } from '@/lib/position-view.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

const FILTERS: readonly { value: PositionFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...MECHANISM_TABS.map((t) => ({ value: t.mechanism, label: t.label })),
];

/** What came in during the period, through one mechanism or all of them; undefined while loading. */
function earnedUsd(earn: EarnResponse | undefined, filter: PositionFilter): string | undefined {
  if (earn === undefined || filter === 'all') return earn?.totalUsd;
  return earn.byMechanism.find((m) => m.mechanism === filter)?.valueUsd ?? '0';
}

type Request<T> = ApiData<T | undefined>;

/** The types shown by a filter. */
const tabsOf = (filter: PositionFilter): readonly MechanismTab[] =>
  MECHANISM_TABS.filter((t) => filter === 'all' || t.mechanism === filter);

const countOf = (filter: PositionFilter, positions: readonly PositionView[]): number =>
  tabsOf(filter).reduce((sum, t) => sum + workingCount(t.mechanism, positions), 0);

function countLine(filter: PositionFilter, positions: readonly PositionView[]): string {
  if (filter !== 'all') return countLabel(filter, positions);
  const count = countOf(filter, positions);
  return count === 1 ? '1 position' : `${String(count)} positions and delegations`;
}

/** The figures of what is shown: at work, earned in the period, average rate, the loan closest to its limit. */
function Figures({
  filter,
  earn,
  positions,
}: Readonly<{
  filter: PositionFilter;
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
}>): JSX.Element {
  const money = useMoney();
  const own = positions.data?.positions;
  const summary = positions.data?.summary;
  const tabs = tabsOf(filter);
  const usd =
    filter === 'all' ? summary?.valueUsd : String(tabs.reduce((sum, t) => sum + workingUsd(t.mechanism, own ?? []), 0));
  const earned = earnedUsd(earn.data, filter);
  const loan = weakestLoan(filter === 'all' || filter === 'lending' ? (own ?? []) : []);
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 @2xl:grid-cols-4">
      <Stat
        bare
        label="At work"
        value={own === undefined || usd === undefined ? noFigure(positions) : money.format(usd)}
        hint={own === undefined ? '' : countLine(filter, own)}
      />
      <Stat
        bare
        label="Earned"
        value={
          earned === undefined ? (
            noFigure(earn)
          ) : (
            <span className={Number(earned) > 0 ? 'text-gain' : ''}>{cameIn(earned, money)}</span>
          )
        }
        hint="In the period"
      />
      {filter === 'all' && summary?.apy ? (
        <Stat
          bare
          label="Average rate"
          value={formatPercent(summary.apy)}
          hint={`A year, on ${money.format(summary.ratedUsd)}`}
        />
      ) : null}
      {loan === undefined ? null : (
        <Stat
          bare
          label="Health factor"
          value={<span className={healthTone(loan.factor)}>{loan.factor}</span>}
          hint={`The lowest, on ${loan.label}`}
        />
      )}
    </div>
  );
}

/** What one mechanism has at work, under its name. */
function Working({
  tab,
  positions,
  sources,
  small,
}: Readonly<{
  tab: MechanismTab;
  positions: readonly PositionView[];
  sources: readonly EarnSource[];
  small: boolean;
}>): JSX.Element | null {
  const money = useMoney();
  const rows = { tab, positions, sources, small };
  if (!hasRows(rows)) return null;
  return (
    <Section
      title={tab.label}
      count={workingCount(tab.mechanism, positions)}
      actions={<span className="text-sm tabular-nums text-sub">{heldLine(tab, positions, money)}</span>}
    >
      <TypeRows {...rows} />
    </Section>
  );
}

/** At the side: what is left to claim, then what came in during the period. */
function Side({
  filter,
  rewards,
  income,
}: Readonly<{
  filter: PositionFilter;
  rewards: readonly Reward[];
  income: readonly EarnSource[];
}>): JSX.Element {
  return (
    <>
      {rewards.length > 0 ? (
        <Section title="Rewards to claim" count={rewards.length}>
          {/* Another filter starts from the first rows again. */}
          <CutList key={filter} items={rewards} render={(r) => <RewardRow key={r.key} reward={r} />} />
        </Section>
      ) : null}
      {income.length > 0 ? (
        <Section title="Income in the period" count={income.length} hint="At the price of the day it came in.">
          <CutList key={filter} items={income} render={(s) => <IncomeRow key={incomeKey(s)} source={s} />} />
        </Section>
      ) : null}
    </>
  );
}

/**
 * The Positions tab: everything at work, or only one mechanism, with what it brought in during the
 * period. One table per mechanism; at the side the rewards to claim and the income of the period.
 */
export function Positions({
  filter,
  onFilter,
  earn,
  positions,
  period,
}: Readonly<{
  filter: PositionFilter;
  onFilter: (filter: PositionFilter) => void;
  earn: Request<EarnResponse>;
  positions: Request<PositionsResponse>;
  /** What chooses the period of the income. */
  period: JSX.Element;
}>): JSX.Element {
  const [small, setSmall] = useState(false);
  const own = positions.data?.positions ?? [];
  const tabs = tabsOf(filter);
  const sources = earn.data?.sources ?? [];
  const income = filter === 'all' ? sources : sourcesOf(filter, sources);
  const shown = tabs.flatMap((t) => positionsOf(t.mechanism, own));
  const rewards = rewardsOf(shown);
  const working = countOf(filter, own);
  const loaded = earn.data !== undefined && positions.data !== undefined;
  const side = rewards.length + income.length > 0;
  return (
    <Columns side={side ? <Side filter={filter} rewards={rewards} income={income} /> : null}>
      <WorkArea>
        <div className="space-y-9">
          <div className="space-y-6">
            <FilterTabs label="Type" options={FILTERS} value={filter} onChange={onFilter} />
            <Figures filter={filter} earn={earn} positions={positions} />
            {period}
            <RefreshError requests={[earn, positions]} />
          </div>
          {loaded && working === 0 && !side ? <Empty>Nothing here for these wallets yet.</Empty> : null}
          {tabs.map((tab) => (
            <Working key={tab.mechanism} tab={tab} positions={own} sources={sources} small={small} />
          ))}
          <SmallToggle
            count={shown.filter(isSmall).length}
            shown={small}
            onToggle={() => {
              setSmall(!small);
            }}
          />
        </div>
      </WorkArea>
    </Columns>
  );
}
