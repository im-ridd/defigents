import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatUsd, signedUsd } from '@/lib/format.ts';
import type { RiskReward } from '@/lib/position.ts';

/** The colour of a gain or a loss. */
export function pnlTone(value: number | null): string {
  if (value === null || value === 0) return 'text-zinc-300';
  return value > 0 ? 'text-emerald-300' : 'text-red-300';
}

function RiskText({ stopPnl, stopShare }: Readonly<Pick<RiskReward, 'stopPnl' | 'stopShare'>>): JSX.Element {
  if (stopPnl === null) return <span className="text-amber-300">Risk: no stop</span>;
  const locked = stopPnl >= 0;
  const text = locked ? `Locked in ${signedUsd(stopPnl)}` : `Risk ${formatUsd(String(-stopPnl))}`;
  if (stopShare < 100) {
    return (
      <span className="text-amber-300">
        {text} · {100 - stopShare}% has no stop
      </span>
    );
  }
  return <span className={locked ? 'text-emerald-300' : 'text-zinc-400'}>{text}</span>;
}

/** Reward over risk from the entry, with what the stops lose and the take profits gain. Fees and funding are left out. */
export function RiskRewardBlock({
  figures,
  className,
}: Readonly<{ figures: RiskReward; className?: string }>): JSX.Element {
  const { stopPnl, stopShare, targetPnl, targetShare, ratio } = figures;
  const part = targetShare < 100 ? ` on ${String(targetShare)}%` : '';
  return (
    <div className={cn('space-y-0.5 border-t border-zinc-800 pt-2 tabular-nums', className)}>
      <p className="flex justify-between gap-3">
        <span className="text-zinc-400">Reward / risk</span>
        <span className="font-medium text-zinc-100">{ratio === null ? '—' : `1 : ${ratio.toFixed(2)}`}</span>
      </p>
      <p className="flex justify-between gap-3">
        <RiskText stopPnl={stopPnl} stopShare={stopShare} />
        <span className="text-right text-zinc-400">
          {targetPnl === null ? 'Reward: no take profit' : `Reward ${formatUsd(String(targetPnl))}${part}`}
        </span>
      </p>
    </div>
  );
}
