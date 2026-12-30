import type { EarnResponse, EarnSource, PositionsResponse, PositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { PositionCard } from '@/components/position-card.tsx';
import { noFigure, RefreshError } from '@/components/refresh-error.tsx';
import { Card, Empty, SectionTitle, ShowMore, Stat, Toggle } from '@/components/ui.tsx';
import {
  byEcosystem,
  delegationsOf,
  firstOf,
  isSmall,
  MECHANISM_TABS,
  positionsOf,
  SMALL_POSITION_USD,
  sourcesOf,
  workingCount,
  type Delegation,
  type MechanismTab,
  type PositionFilter,
} from '@/lib/earn-view.ts';
import { formatAmount, formatPercent, formatUsd } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { incomeKey, incomeLabel } from '@/lib/income.ts';
import type { ApiData } from '@/lib/use-api-data.ts';

const amounts = (source: EarnSource): string =>
  source.amounts.map((a) => `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim()).join(' · ');

function SourceRow({ source }: Readonly<{ source: EarnSource }>): JSX.Element {
  const money = useMoney();
  return (
    <li className="flex items-start justify-between gap-4 border-t border-line py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate font-medium text-ink">{incomeLabel(source)}</p>
        <p className="text-xs text-mute">{source.chainName}</p>
      </div>
      <div className="text-right">
        <p className="font-medium tabular-nums text-ink">
          {source.valueUsd === null ? 'No price' : money.format(source.valueUsd)}
        </p>
        <p className="text-xs tabular-nums text-mute">{amounts(source)}</p>
      </div>
    </li>
  );
}

/** The yearly return, or why there is none: no payouts, or too few days of them (or no price). */
function returnLabel(d: Delegation): string {
  if (d.apr !== null) return `${formatPercent(d.apr)} APR`;
  return d.earned ? 'APR not known yet' : 'Not paid';
}

function DelegationRow({ delegation: d }: Readonly<{ delegation: Delegation }>): JSX.Element {
  const money = useMoney();
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-t border-line py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <div className="min-w-0">
        <p className="truncate font-medium text-ink">@{d.account}</p>
        <p className="truncate text-xs text-mute">
          {d.chainName} · {d.walletLabel}
        </p>
      </div>
      <div className="text-right">
        <p className="tabular-nums text-ink">
          {formatAmount(d.amount)} {d.symbol ?? ''}
        </p>
        <p className="text-xs tabular-nums text-mute">{money.format(d.valueUsd)}</p>
      </div>
      <div className="col-span-2 flex justify-between gap-4 text-xs sm:col-span-1 sm:block sm:min-w-28 sm:text-right">
        <p className={d.apr === null ? 'text-mute' : 'font-medium text-gain'}>{returnLabel(d)}</p>
        {d.earned ? <p className="tabular-nums text-sub">+{money.format(d.earned.valueUsd)} in the period</p> : null}
      </div>
    </li>
  );
}

/** Groups of cards, one per ecosystem. */
function PositionGroups({
  positions,
  delegations,
}: Readonly<{ positions: readonly PositionView[]; delegations: boolean }>): JSX.Element {
  return (
    <div className="space-y-5">
      {byEcosystem(positions).map((group) => (
        <div key={group.ecosystem}>
          <h3 className="mb-2 text-xs font-medium tracking-wide text-mute uppercase">{group.ecosystem}</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {group.items.map((p) => (
              <PositionCard key={`${p.walletId}|${p.chainId}|${p.key}`} position={p} delegations={delegations} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function SmallToggle({
  count,
  shown,
  onToggle,
}: Readonly<{ count: number; shown: boolean; onToggle: () => void }>): JSX.Element | null {
  if (count === 0) return null;
  const limit = formatUsd(String(SMALL_POSITION_USD));
  const label = count === 1 ? '1 position' : `${String(count)} positions`;
  return (
    <button type="button" onClick={onToggle} className="mt-3 text-xs text-mute hover:text-sub">
      {shown ? `Hide positions under ${limit}` : `${label} under ${limit} hidden · Show`}
    </button>
  );
}

/** Rows shown before "Show more" in the lists. */
const LIST_ROWS = 6;

/** A list in a card, cut to its first rows. */
function CutList<T>({
  items,
  render,
}: Readonly<{ items: readonly T[]; render: (item: T) => JSX.Element }>): JSX.Element {
  const [all, setAll] = useState(false);
  const { shown, hidden } = firstOf(items, LIST_ROWS, all);
  return (
    <Card>
      <ul className="text-sm">{shown.map(render)}</ul>
      <ShowMore
        hidden={hidden}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </Card>
  );
}

function OwnPositions({
  title,
  positions,
}: Readonly<{ title: string; positions: readonly PositionView[] }>): JSX.Element | null {
  const [showSmall, setShowSmall] = useState(false);
  if (positions.length === 0) return null;
  const small = positions.filter(isSmall);
  const shown = showSmall ? positions : positions.filter((p) => !isSmall(p));
  return (
    <section>
      <SectionTitle title={title} count={positions.length} />
      <PositionGroups positions={shown} delegations={false} />
      <SmallToggle
        count={small.length}
        shown={showSmall}
        onToggle={() => {
          setShowSmall(!showSmall);
        }}
      />
    </section>
  );
}

/** What one mechanism has at work: the accounts delegated to, or its positions per ecosystem. */
function Working({
  tab,
  positions,
  sources,
}: Readonly<{
  tab: MechanismTab;
  positions: readonly PositionView[];
  sources: readonly EarnSource[];
}>): JSX.Element | null {
  if (tab.mechanism !== 'delegation') {
    return <OwnPositions title={tab.label} positions={positionsOf(tab.mechanism, positions)} />;
  }
  const delegations = delegationsOf(positions, sources);
  if (delegations.length === 0) return null;
  return (
    <section>
      <SectionTitle title={tab.label} count={delegations.length} />
      <CutList items={delegations} render={(d) => <DelegationRow key={d.key} delegation={d} />} />
    </section>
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

/**
 * The Positions tab: everything at work, or only one mechanism, with what it brought in during the
 * period. One section per mechanism, then the income of the period.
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
  earn: ApiData<EarnResponse | undefined>;
  positions: ApiData<PositionsResponse | undefined>;
  /** What chooses the period of the income. */
  period: JSX.Element;
}>): JSX.Element {
  const money = useMoney();
  const own = positions.data?.positions;
  const tabs = MECHANISM_TABS.filter((t) => filter === 'all' || t.mechanism === filter);
  const sources = earn.data?.sources ?? [];
  const income = filter === 'all' ? sources : sourcesOf(filter, sources);
  const working = tabs.reduce((sum, t) => sum + workingCount(t.mechanism, own ?? []), 0);
  const earned = earnedUsd(earn.data, filter);
  const loaded = earn.data !== undefined && own !== undefined;
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Toggle
            label="Type"
            options={FILTERS}
            value={filter}
            onChange={onFilter}
            className="max-w-full overflow-x-auto sm:w-fit"
          />
          {period}
        </div>
        {filter === 'all' ? null : <p className="text-sm text-sub">{tabs[0]?.blurb}</p>}
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <Stat
            label="Earned"
            value={earned === undefined ? noFigure(earn) : money.format(earned)}
            hint="In the period"
          />
          <Stat
            label="At work"
            value={own === undefined ? noFigure(positions) : working}
            hint={filter === 'all' ? 'Positions and delegations' : 'In your wallets'}
          />
        </div>
        <RefreshError requests={[earn, positions]} />
      </div>
      {loaded && working === 0 && income.length === 0 ? <Empty>Nothing here for these wallets yet.</Empty> : null}
      {tabs.map((tab) => (
        <Working key={tab.mechanism} tab={tab} positions={own ?? []} sources={sources} />
      ))}
      {income.length > 0 ? (
        <section>
          <SectionTitle title="Income in the period" count={income.length} />
          {/* Another filter starts from the first rows again. */}
          <CutList key={filter} items={income} render={(s) => <SourceRow key={incomeKey(s)} source={s} />} />
        </section>
      ) : null}
    </div>
  );
}
