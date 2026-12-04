import type { EarnSource, PositionView, YieldSuggestion } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { YieldSuggestions, type YieldIdeas } from '@/components/earn/yield-suggestions.tsx';
import { PositionCard } from '@/components/position-card.tsx';
import { Card, SectionTitle, ShowMore, Stat } from '@/components/ui.tsx';
import {
  bestApy,
  byEcosystem,
  delegationsOf,
  firstOf,
  isSmall,
  positionsOf,
  SMALL_POSITION_USD,
  sourcesOf,
  type Delegation,
  type MechanismTab,
} from '@/lib/earn-view.ts';
import { formatAmount, formatPercent, formatUsd } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { incomeKey, incomeLabel } from '@/lib/income.ts';

const amounts = (source: EarnSource): string =>
  source.amounts.map((a) => `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim()).join(' · ');

function SourceRow({ source }: Readonly<{ source: EarnSource }>): JSX.Element {
  const money = useMoney();
  return (
    <li className="flex items-start justify-between gap-4 border-t border-zinc-800 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">{incomeLabel(source)}</p>
        <p className="text-xs text-zinc-500">{source.chainName}</p>
      </div>
      <div className="text-right">
        <p className="font-medium tabular-nums text-zinc-100">
          {source.valueUsd === null ? 'No price' : money.format(source.valueUsd)}
        </p>
        <p className="text-xs tabular-nums text-zinc-500">{amounts(source)}</p>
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
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-t border-zinc-800 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">@{d.account}</p>
        <p className="truncate text-xs text-zinc-500">
          {d.chainName} · {d.walletLabel}
        </p>
      </div>
      <div className="text-right">
        <p className="tabular-nums text-zinc-100">
          {formatAmount(d.amount)} {d.symbol ?? ''}
        </p>
        <p className="text-xs tabular-nums text-zinc-500">{money.format(d.valueUsd)}</p>
      </div>
      <div className="col-span-2 flex justify-between gap-4 text-xs sm:col-span-1 sm:block sm:min-w-28 sm:text-right">
        <p className={d.apr === null ? 'text-zinc-500' : 'font-medium text-emerald-300'}>{returnLabel(d)}</p>
        {d.earned ? (
          <p className="tabular-nums text-zinc-400">+{money.format(d.earned.valueUsd)} in the period</p>
        ) : null}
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
          <h3 className="mb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">{group.ecosystem}</h3>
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
    <button type="button" onClick={onToggle} className="mt-3 text-xs text-zinc-500 hover:text-zinc-300">
      {shown ? `Hide positions under ${limit}` : `${label} under ${limit} hidden · Show`}
    </button>
  );
}

/** Rows shown before "Show more" in the lists of a tab. */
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

function OwnPositions({ positions }: Readonly<{ positions: readonly PositionView[] }>): JSX.Element | null {
  const [showSmall, setShowSmall] = useState(false);
  if (positions.length === 0) return null;
  const small = positions.filter(isSmall);
  const shown = showSmall ? positions : positions.filter((p) => !isSmall(p));
  return (
    <section>
      <SectionTitle title="Your positions" count={positions.length} />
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

/** The tab's figures: earned in the period, what is at work, the ideas. */
function TabFigures({
  tab,
  earnedUsd,
  working,
  ideas,
}: Readonly<{
  tab: MechanismTab;
  earnedUsd: string | undefined;
  working: number;
  ideas: readonly YieldSuggestion[];
}>): JSX.Element {
  const noun = tab.mechanism === 'delegation' ? 'Delegations' : 'Positions';
  const money = useMoney();
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      <Stat
        label="Earned"
        accent={tab.accent}
        value={earnedUsd === undefined ? '…' : money.format(earnedUsd)}
        hint="In the period"
      />
      <Stat label={noun} value={working} hint={working === 0 ? 'None yet' : 'In your wallets'} />
      <Stat
        label="Ideas"
        value={ideas.length}
        hint={ideas.length > 0 ? `Up to ${formatPercent(bestApy(ideas))} APR` : 'None now'}
        onClick={
          ideas.length > 0
            ? () => {
                document.getElementById('ideas')?.scrollIntoView({ behavior: 'smooth' });
              }
            : undefined
        }
      />
    </div>
  );
}

export interface PanelProps {
  readonly tab: MechanismTab;
  /** Earned through this mechanism in the period; undefined while loading. */
  readonly earnedUsd: string | undefined;
  readonly sources: readonly EarnSource[];
  readonly positions: readonly PositionView[];
  /** Ideas of every mechanism, with the workspace's choices on protocols. */
  readonly ideas: YieldIdeas;
}

/**
 * One tab: its figures, then what is delegated, the positions per ecosystem, the income of the
 * period and the ideas for the coins held, each in its own section.
 */
export function MechanismPanel({ tab, earnedUsd, sources, positions, ideas: all }: PanelProps): JSX.Element {
  const { mechanism } = tab;
  const income = sourcesOf(mechanism, sources);
  const own = positionsOf(mechanism, positions);
  const delegations = mechanism === 'delegation' ? delegationsOf(positions, sources) : [];
  const ideas = all.suggestions.filter((s) => s.mechanism === mechanism);
  const empty = income.length === 0 && own.length === 0 && delegations.length === 0 && ideas.length === 0;
  return (
    <div className="space-y-8">
      <p className="text-sm text-zinc-400">{tab.blurb}</p>
      <TabFigures tab={tab} earnedUsd={earnedUsd} working={own.length + delegations.length} ideas={ideas} />
      {empty ? <p className="text-sm text-zinc-500">Nothing here for these wallets yet.</p> : null}
      {delegations.length > 0 ? (
        <section>
          <SectionTitle title="Delegated to" count={delegations.length} />
          <CutList items={delegations} render={(d) => <DelegationRow key={d.key} delegation={d} />} />
        </section>
      ) : null}
      <OwnPositions positions={own} />
      {income.length > 0 ? (
        <section>
          <SectionTitle title="Income in the period" count={income.length} />
          <CutList items={income} render={(s) => <SourceRow key={incomeKey(s)} source={s} />} />
        </section>
      ) : null}
      {ideas.length > 0 || all.preferences.length > 0 ? (
        <section id="ideas" className="scroll-mt-24">
          <YieldSuggestions suggestions={ideas} preferences={all.preferences} onChoose={all.onChoose} />
        </section>
      ) : null}
    </div>
  );
}
