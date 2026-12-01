import type { PositionRoleView, PositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Card } from '@/components/ui.tsx';
import { formatAmount, formatDate, formatUsd } from '@/lib/format.ts';

const ROLE_LABEL: Readonly<Record<PositionRoleView, string>> = {
  staked: 'Own',
  'delegated-out': 'Delegated to others',
  'delegated-in': 'Received from others',
  unclaimed: 'Rewards to claim',
  unstaking: 'Unstaking',
};

const shown = (a: { amount: string; symbol: string | null }): string =>
  `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim();

/** A staking position: own, delegated and received power, rewards to claim, power down in progress. */
export function PositionCard({ position }: Readonly<{ position: PositionView }>): JSX.Element {
  const { next, entries } = position;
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
            </dd>
          </div>
        ))}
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
            Delegated to {entries.length} {entries.length === 1 ? 'account' : 'accounts'}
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
