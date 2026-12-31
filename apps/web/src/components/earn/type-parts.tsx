import type { EarnMechanism, EarnSource, PositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { DelegationRows, PositionRows } from '@/components/earn/position-rows.tsx';
import { TextButton } from '@/components/ui.tsx';
import {
  delegationsOf,
  isSmall,
  positionsOf,
  SMALL_POSITION_USD,
  workingCount,
  workingUsd,
  type Delegation,
  type MechanismTab,
} from '@/lib/earn-view.ts';
import { formatAmount, formatUsd, plural } from '@/lib/format.ts';
import { incomeLabel } from '@/lib/income.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import type { Reward } from '@/lib/position-view.ts';

/** The pieces of Earn that the page of a computer and the one of a phone share. */

/** An amount that came in: with its plus, unless nothing did. */
export const cameIn = (usd: string, money: Money): string => `${Number(usd) > 0 ? '+' : ''}${money.format(usd)}`;

/** "2 positions", "1 delegation". */
export const countLabel = (mechanism: EarnMechanism, positions: readonly PositionView[]): string =>
  plural(workingCount(mechanism, positions), mechanism === 'delegation' ? 'delegation' : 'position');

const byValue = (a: PositionView, b: PositionView): number => Number(b.valueUsd) - Number(a.valueUsd);

/** What a mechanism holds; power lent to others is named apart, because the rows still count it as owned. */
export function heldLine(tab: MechanismTab, positions: readonly PositionView[], money: Money): string {
  const held = money.format(String(workingUsd(tab.mechanism, positions)));
  const lent = tab.mechanism === 'staking' ? workingUsd('delegation', positions) : 0;
  return lent > 0 ? `${held} and ${money.format(String(lent))} delegated` : held;
}

interface TypeRowsProps {
  readonly tab: MechanismTab;
  readonly positions: readonly PositionView[];
  readonly sources: readonly EarnSource[];
  /** Also the ones worth next to nothing. */
  readonly small: boolean;
}

/** The positions of a mechanism, the largest first, and the accounts power is lent to. */
function rowsOf({ tab, positions, sources, small }: TypeRowsProps): { own: PositionView[]; lent: Delegation[] } {
  return {
    own: positionsOf(tab.mechanism, positions)
      .filter((p) => small || !isSmall(p))
      .toSorted(byValue),
    lent: tab.mechanism === 'delegation' ? delegationsOf(positions, sources) : [],
  };
}

/** Whether a mechanism has anything to show. */
export function hasRows(props: TypeRowsProps): boolean {
  const { own, lent } = rowsOf(props);
  return own.length + lent.length > 0;
}

/** What one mechanism has at work: the accounts delegated to, or its positions. */
export function TypeRows(props: TypeRowsProps): JSX.Element | null {
  const { own, lent } = rowsOf(props);
  if (own.length > 0) return <PositionRows positions={own} />;
  return lent.length > 0 ? <DelegationRows delegations={lent} /> : null;
}

export function SmallToggle({
  count,
  shown,
  onToggle,
}: Readonly<{ count: number; shown: boolean; onToggle: () => void }>): JSX.Element | null {
  if (count === 0) return null;
  const limit = formatUsd(String(SMALL_POSITION_USD));
  return (
    <div>
      <TextButton quiet onClick={onToggle}>
        {shown ? `Hide positions under ${limit}` : `${plural(count, 'position')} under ${limit} hidden · Show`}
      </TextButton>
    </div>
  );
}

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

export function RewardRow({ reward }: Readonly<{ reward: Reward }>): JSX.Element {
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

export function IncomeRow({ source }: Readonly<{ source: EarnSource }>): JSX.Element {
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
