import type { EarnMechanism, EarnResponse, EarnSource, PositionsResponse, PositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { CutList } from '@/components/earn/cut-list.tsx';
import { DelegationRows, PositionRows } from '@/components/earn/position-rows.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { FilterTabs } from '@/components/swipe-sections.tsx';
import { Columns, Empty, Section, Stat, TextButton } from '@/components/ui.tsx';
import {
  delegationsOf,
  isSmall,
  MECHANISM_TABS,
  positionsOf,
  SMALL_POSITION_USD,
  sourcesOf,
  workingCount,
  workingUsd,
  type MechanismTab,
  type PositionFilter,
} from '@/lib/earn-view.ts';
import { formatAmount, formatPercent, formatUsd, plural } from '@/lib/format.ts';
import { incomeKey, incomeLabel } from '@/lib/income.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { healthTone, rewardsOf, weakestLoan, type Reward } from '@/lib/position-view.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

const amounts = (source: EarnSource): string =>
  source.amounts.map((a) => `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim()).join(' · ');

/** A line of the side lists: what and where, then how much. */
function SideRow({
  name,
  where,
  value,
  under,
  gain = false,
}: Readonly<{ name: string; where: string; value: string; under: string; gain?: boolean }>): JSX.Element {
  return (
    <li className="flex items-start justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-ink">{name}</p>
        <p className="truncate text-xs text-mute">{where}</p>
      </div>
      <div className="shrink-0 text-right tabular-nums">
        <p className={gain ? 'text-gain' : 'text-ink'}>{value}</p>
        <p className="text-xs text-mute">{under}</p>
      </div>
    </li>
  );
}

function RewardRow({ reward }: Readonly<{ reward: Reward }>): JSX.Element {
  const money = useMoney();
  return (
    <SideRow
      name={reward.position}
      where={`${reward.chainName} · ${reward.walletLabel}`}
      value={reward.amount}
      under={reward.valueUsd === null ? 'No price' : money.format(reward.valueUsd)}
    />
  );
}

function IncomeRow({ source }: Readonly<{ source: EarnSource }>): JSX.Element {
  const money = useMoney();
  return (
    <SideRow
      name={incomeLabel(source)}
      where={source.chainName}
      value={source.valueUsd === null ? 'No price' : `+${money.format(source.valueUsd)}`}
      under={amounts(source)}
      gain={source.valueUsd !== null}
    />
  );
}

const FILTERS: readonly { value: PositionFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...MECHANISM_TABS.map((t) => ({ value: t.mechanism, label: t.label })),
];

/** What came in during the period, through one mechanism or all of them; undefined while loading. */
function earnedUsd(earn: EarnResponse | undefined, filter: PositionFilter): string | undefined {
  if (earn === undefined || filter === 'all') return earn?.totalUsd;
  return earn.byMechanism.find((m) => m.mechanism === filter)?.valueUsd ?? '0';
}

/** An amount that came in: with its plus, unless nothing did. */
export const cameIn = (usd: string, money: Money): string => `${Number(usd) > 0 ? '+' : ''}${money.format(usd)}`;

type Request<T> = ApiData<T | undefined>;

/** The types shown by a filter. */
const tabsOf = (filter: PositionFilter): readonly MechanismTab[] =>
  MECHANISM_TABS.filter((t) => filter === 'all' || t.mechanism === filter);

const countOf = (filter: PositionFilter, positions: readonly PositionView[]): number =>
  tabsOf(filter).reduce((sum, t) => sum + workingCount(t.mechanism, positions), 0);

/** "2 positions", "1 delegation". */
export const countLabel = (mechanism: EarnMechanism, positions: readonly PositionView[]): string =>
  plural(workingCount(mechanism, positions), mechanism === 'delegation' ? 'delegation' : 'position');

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
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-4">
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

const byValue = (a: PositionView, b: PositionView): number => Number(b.valueUsd) - Number(a.valueUsd);

/** What a mechanism holds; power lent to others is named apart, because the rows still count it as owned. */
function heldLine(tab: MechanismTab, positions: readonly PositionView[], money: Money): string {
  const held = money.format(String(workingUsd(tab.mechanism, positions)));
  const lent = tab.mechanism === 'staking' ? workingUsd('delegation', positions) : 0;
  return lent > 0 ? `${held} and ${money.format(String(lent))} delegated` : held;
}

/** What one mechanism has at work: the accounts delegated to, or its positions, the largest first. */
function Working({
  tab,
  positions,
  sources,
  small,
}: Readonly<{
  tab: MechanismTab;
  positions: readonly PositionView[];
  sources: readonly EarnSource[];
  /** Also the ones worth next to nothing. */
  small: boolean;
}>): JSX.Element | null {
  const money = useMoney();
  const delegations = tab.mechanism === 'delegation' ? delegationsOf(positions, sources) : [];
  const own = positionsOf(tab.mechanism, positions)
    .filter((p) => small || !isSmall(p))
    .toSorted(byValue);
  if (delegations.length + own.length === 0) return null;
  return (
    <Section
      title={tab.label}
      count={workingCount(tab.mechanism, positions)}
      actions={<span className="text-sm tabular-nums text-sub">{heldLine(tab, positions, money)}</span>}
    >
      {own.length > 0 ? <PositionRows positions={own} /> : <DelegationRows delegations={delegations} />}
    </Section>
  );
}

function SmallToggle({
  count,
  shown,
  onToggle,
}: Readonly<{ count: number; shown: boolean; onToggle: () => void }>): JSX.Element | null {
  if (count === 0) return null;
  const limit = formatUsd(String(SMALL_POSITION_USD));
  return (
    <TextButton quiet onClick={onToggle}>
      {shown ? `Hide positions under ${limit}` : `${plural(count, 'position')} under ${limit} hidden · Show`}
    </TextButton>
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
  const main = (
    <>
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
    </>
  );
  return (
    <div className="space-y-8">
      <div className="space-y-6">
        <FilterTabs label="Type" options={FILTERS} value={filter} onChange={onFilter} />
        {filter === 'all' ? null : <p className="text-sm text-sub">{tabs[0]?.blurb}</p>}
        <Figures filter={filter} earn={earn} positions={positions} />
        {period}
        <RefreshError requests={[earn, positions]} />
      </div>
      {side ? (
        <Columns side={<Side filter={filter} rewards={rewards} income={income} />}>{main}</Columns>
      ) : (
        <div className="space-y-10">{main}</div>
      )}
    </div>
  );
}
