import type { EarnMechanism, EarnSource, PositionView, YieldSuggestion } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { PositionCard } from '@/components/position-card.tsx';
import { Card } from '@/components/ui.tsx';
import {
  byEcosystem,
  delegationsOf,
  isSmall,
  positionsOf,
  SMALL_POSITION_USD,
  sourcesOf,
  type Delegation,
} from '@/lib/earn-view.ts';
import { formatAmount, formatPercent, formatUsd } from '@/lib/format.ts';
import { incomeKey, incomeLabel } from '@/lib/income.ts';

const amounts = (source: EarnSource): string =>
  source.amounts.map((a) => `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim()).join(' · ');

function SourceRow({ source }: Readonly<{ source: EarnSource }>): JSX.Element {
  return (
    <li className="flex items-start justify-between gap-4 border-t border-zinc-800 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">{incomeLabel(source)}</p>
        <p className="text-xs text-zinc-500">{source.chainName}</p>
      </div>
      <div className="text-right">
        <p className="font-medium tabular-nums text-zinc-100">
          {source.valueUsd === null ? 'No price' : formatUsd(source.valueUsd)}
        </p>
        <p className="text-xs tabular-nums text-zinc-500">{amounts(source)}</p>
      </div>
    </li>
  );
}

/** Income of one mechanism in the period, per source. */
export function SourceList({ sources }: Readonly<{ sources: readonly EarnSource[] }>): JSX.Element {
  return (
    <ul>
      {sources.map((s) => (
        <SourceRow key={incomeKey(s)} source={s} />
      ))}
    </ul>
  );
}

/** The yearly return, or why there is none: no payouts, or too few days of them (or no price). */
function returnLabel(d: Delegation): string {
  if (d.apr !== null) return `${formatPercent(d.apr)} APR`;
  return d.earned ? 'APR not known yet' : 'Not paid';
}

function DelegationRow({ delegation: d }: Readonly<{ delegation: Delegation }>): JSX.Element {
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-zinc-800 py-3 first:border-t-0 sm:grid-cols-[1fr_auto_auto]">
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
        <p className="text-xs tabular-nums text-zinc-500">{formatUsd(d.valueUsd)}</p>
      </div>
      <div className="col-span-2 flex justify-between gap-4 text-xs sm:col-span-1 sm:block sm:min-w-28 sm:text-right">
        <p className={d.apr === null ? 'text-zinc-500' : 'font-medium text-emerald-300'}>{returnLabel(d)}</p>
        {d.earned ? <p className="tabular-nums text-zinc-400">+{formatUsd(d.earned.valueUsd)} in the period</p> : null}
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
    <>
      {byEcosystem(positions).map((group) => (
        <section key={group.ecosystem} className="mt-6">
          <h3 className="mb-3 text-xs font-medium tracking-wide text-zinc-500 uppercase">{group.ecosystem}</h3>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {group.items.map((p) => (
              <PositionCard key={`${p.walletId}|${p.chainId}|${p.key}`} position={p} delegations={delegations} />
            ))}
          </div>
        </section>
      ))}
    </>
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
    <button type="button" onClick={onToggle} className="mt-4 text-xs text-zinc-500 hover:text-zinc-300">
      {shown ? `Hide positions under ${limit}` : `${label} under ${limit} hidden · Show`}
    </button>
  );
}

/** Rate split into base and rewards when both are known ("4.1% + 1.3% rewards"). */
function rateParts(s: YieldSuggestion): string | null {
  if (s.apyReward === null || Number(s.apyReward) === 0) return null;
  return `${formatPercent(s.apyBase ?? '0')} + ${formatPercent(s.apyReward)} in reward tokens`;
}

function SuggestionRow({ suggestion: s }: Readonly<{ suggestion: YieldSuggestion }>): JSX.Element {
  const parts = rateParts(s);
  return (
    <li className="flex items-start justify-between gap-4 border-t border-zinc-800 py-3 first:border-t-0">
      <div className="min-w-0">
        <p className="truncate font-medium text-zinc-100">
          {s.symbol ?? '?'} on {s.protocolName}
        </p>
        <p className="text-xs text-zinc-500">
          {s.chainName} · {s.poolSymbol} pool · {formatUsd(s.tvlUsd, true)} deposited
        </p>
        <p className="text-xs text-zinc-500">
          You hold {formatAmount(s.heldAmount)} {s.symbol ?? ''} ({formatUsd(s.heldUsd)})
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="font-medium tabular-nums text-emerald-300">{formatPercent(s.apy)} APR</p>
        <p className="text-xs tabular-nums text-zinc-400">about {formatUsd(s.yearlyUsd)} a year</p>
        {parts ? <p className="text-xs text-zinc-500">{parts}</p> : null}
      </div>
    </li>
  );
}

/** Where the coins held could earn through this mechanism: information, not advice. */
function Suggestions({ suggestions }: Readonly<{ suggestions: readonly YieldSuggestion[] }>): JSX.Element | null {
  if (suggestions.length === 0) return null;
  return (
    <Card
      title="Ideas for the coins you hold"
      description="Large pools of well-known protocols on the same network. Information, not advice: rates change every day, and every protocol has its own risks."
      className="mt-6"
    >
      <ul className="text-sm">
        {suggestions.map((s) => (
          <SuggestionRow key={`${s.chainId}|${s.assetId}|${s.protocol}|${s.poolSymbol}`} suggestion={s} />
        ))}
      </ul>
    </Card>
  );
}

export interface PanelProps {
  readonly mechanism: EarnMechanism;
  readonly blurb: string;
  readonly sources: readonly EarnSource[];
  readonly positions: readonly PositionView[];
  readonly suggestions: readonly YieldSuggestion[];
}

/** One tab: what came in through this mechanism, then what earns it, per ecosystem. */
export function MechanismPanel({ mechanism, blurb, sources, positions, suggestions }: PanelProps): JSX.Element {
  const [showSmall, setShowSmall] = useState(false);
  const income = sourcesOf(mechanism, sources);
  const own = positionsOf(mechanism, positions);
  const small = own.filter(isSmall);
  const shown = showSmall ? own : own.filter((p) => !isSmall(p));
  const delegations = mechanism === 'delegation' ? delegationsOf(positions, sources) : [];
  const ideas = suggestions.filter((s) => s.mechanism === mechanism);
  const empty = income.length === 0 && own.length === 0 && delegations.length === 0 && ideas.length === 0;
  return (
    <div>
      <p className="text-sm text-zinc-400">{blurb}</p>
      {empty ? <p className="mt-6 text-sm text-zinc-500">Nothing here for these wallets yet.</p> : null}
      {delegations.length > 0 ? (
        <Card title="Delegated to" className="mt-6">
          <ul className="text-sm">
            {delegations.map((d) => (
              <DelegationRow key={d.key} delegation={d} />
            ))}
          </ul>
        </Card>
      ) : null}
      {income.length > 0 ? (
        <Card title="Income in the period" className="mt-6">
          <SourceList sources={income} />
        </Card>
      ) : null}
      <PositionGroups positions={shown} delegations={false} />
      <SmallToggle
        count={small.length}
        shown={showSmall}
        onToggle={() => {
          setShowSmall(!showSmall);
        }}
      />
      <Suggestions suggestions={ideas} />
    </div>
  );
}
