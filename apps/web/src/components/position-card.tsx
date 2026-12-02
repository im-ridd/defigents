import type { PositionRoleView, PositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Card } from '@/components/ui.tsx';
import { formatAmount, formatDate, formatPercent, formatUsd } from '@/lib/format.ts';

const ROLE_LABEL: Readonly<Record<PositionRoleView, string>> = {
  staked: 'Own',
  'delegated-out': 'Delegated to others',
  'delegated-in': 'Received from others',
  unclaimed: 'Rewards to claim',
  unstaking: 'Unstaking',
  supplied: 'Supplied',
  borrowed: 'Borrowed',
};

/** Below 1 the position can be liquidated: red under 1.1, amber under 1.5. */
function healthTone(factor: number): string {
  if (factor < 1.1) return 'text-red-300';
  return factor < 1.5 ? 'text-amber-300' : 'text-emerald-300';
}

/** Steem/Hive Power: its rate is the chain's base yield, without curation or paid delegations. */
const POWER = new Set(['steem-power', 'hive-power']);

const shown = (a: { amount: string; symbol: string | null }): string =>
  `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim();

/**
 * A position: own, delegated and received power, the yearly return of paid delegations, rewards to
 * claim, power down in progress; supplied and borrowed with the health factor for loans.
 */
export function PositionCard({
  position,
  delegations = true,
}: Readonly<{
  position: PositionView;
  /** False on the Staking tab: the accounts delegated to are listed on the Delegations tab. */
  delegations?: boolean;
}>): JSX.Element {
  const { next } = position;
  const entries = delegations ? position.entries : [];
  return (
    <Card title={position.label} description={`${position.chainName} · ${position.walletLabel}`}>
      <dl className="space-y-2 text-sm">
        {position.lines.map((line, i) => (
          <div key={`${line.role}-${line.assetId}-${String(i)}`} className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">{ROLE_LABEL[line.role]}</dt>
            <dd className="text-right tabular-nums text-zinc-100">
              {shown(line)}
              {line.valueUsd === null ? null : (
                <span className="ml-2 text-xs text-zinc-500">{formatUsd(line.valueUsd)}</span>
              )}
              {line.apy === null ? null : (
                <span className="ml-2 text-xs text-emerald-300">{formatPercent(line.apy)}</span>
              )}
            </dd>
          </div>
        ))}
        {entries.flatMap((e) =>
          e.apr === null
            ? []
            : [
                <div key={`apr-${e.name}`} className="flex items-baseline justify-between gap-4">
                  <dt className="text-zinc-400">Return from @{e.name}</dt>
                  <dd className="text-right tabular-nums text-emerald-300">{formatPercent(e.apr)} APR</dd>
                </div>,
              ],
        )}
        {position.apy === null ? null : (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">{POWER.has(position.protocol) ? 'Base staking yield' : 'Yearly return'}</dt>
            <dd className="text-right font-medium tabular-nums text-emerald-300">{formatPercent(position.apy)} APR</dd>
          </div>
        )}
        {position.apy !== null && POWER.has(position.protocol) ? (
          <p className="text-xs text-zinc-500">
            What power earns by itself from the chain&apos;s inflation, without curating or delegating.
          </p>
        ) : null}
        {position.health ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">Health factor</dt>
            <dd
              className={`text-right tabular-nums ${position.health.factor === null ? 'text-zinc-100' : healthTone(Number(position.health.factor))}`}
            >
              {position.health.factor ?? 'No debt'}
            </dd>
          </div>
        ) : null}
        {next ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-zinc-400">Power down</dt>
            <dd className="text-right tabular-nums text-zinc-100">
              {shown(next)} <span className="text-xs text-zinc-500">next on {formatDate(next.at)}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      {entries.length > 0 ? (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-zinc-400">
            {position.lines.some((l) => l.role === 'delegated-out') ? 'Delegated to ' : ''}
            {entries.length} {entries.length === 1 ? 'account' : 'accounts'}
          </summary>
          <ul className="mt-2 space-y-1">
            {entries.map((e) => (
              <li key={e.name} className="flex justify-between gap-4 tabular-nums">
                <span className="truncate text-zinc-300">@{e.name}</span>
                <span className="text-zinc-100">{shown(e)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <p className="mt-4 text-xs text-zinc-500">Updated {formatDate(position.updatedAt)}</p>
    </Card>
  );
}
