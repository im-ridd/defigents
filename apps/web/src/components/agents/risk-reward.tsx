import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatUsd, signedUsd } from '@/lib/format.ts';
import type { RiskReward } from '@/lib/position.ts';

/** The colour of a gain or a loss. */
export function pnlTone(value: number | null): string {
  if (value === null || value === 0) return 'text-sub';
  return value > 0 ? 'text-gain' : 'text-loss';
}

function RiskText({ stopPnl, stopShare }: Readonly<Pick<RiskReward, 'stopPnl' | 'stopShare'>>): JSX.Element {
  if (stopPnl === null) return <span className="text-warn">Risk: no stop</span>;
  const locked = stopPnl >= 0;
  const text = locked ? `Locked in ${signedUsd(stopPnl)}` : `Risk ${formatUsd(String(-stopPnl))}`;
  if (stopShare < 100) {
    return (
      <span className="text-warn">
        {text} · {100 - stopShare}% has no stop
      </span>
    );
  }
  return <span className={locked ? 'text-gain' : 'text-sub'}>{text}</span>;
}

/** The two sides of the trade as one bar, risk then reward: as long as the money in each. */
function BalanceBar({ ratio }: Readonly<{ ratio: number }>): JSX.Element {
  const reward = Math.min(95, Math.max(5, (ratio / (1 + ratio)) * 100));
  return (
    <span aria-hidden className="mb-2 flex h-2 gap-0.5">
      <span className="flex-1 rounded-sm bg-loss" />
      <span className="rounded-sm bg-gain" style={{ width: `${String(reward)}%` }} />
    </span>
  );
}

/** Reward over risk from the entry, with what the stops lose and the take profits gain. Fees and funding are left out. */
export function RiskRewardBlock({
  figures,
  className,
}: Readonly<{ figures: RiskReward; className?: string }>): JSX.Element {
  const { stopPnl, stopShare, targetPnl, targetShare, ratio } = figures;
  const part = targetShare < 100 ? ` on ${String(targetShare)}%` : '';
  return (
    <div className={cn('space-y-0.5 tabular-nums', className)}>
      {ratio === null ? null : <BalanceBar ratio={ratio} />}
      <p className="flex justify-between gap-3">
        <span className="text-sub">Reward / risk</span>
        <span className="font-medium text-ink">{ratio === null ? '—' : `1 : ${ratio.toFixed(2)}`}</span>
      </p>
      <p className="flex justify-between gap-3">
        <RiskText stopPnl={stopPnl} stopShare={stopShare} />
        <span className="text-right text-sub">
          {targetPnl === null ? 'Reward: no take profit' : `Reward ${formatUsd(String(targetPnl))}${part}`}
        </span>
      </p>
    </div>
  );
}
