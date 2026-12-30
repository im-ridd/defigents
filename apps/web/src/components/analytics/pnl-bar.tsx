import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import type { PnlScale } from '@/lib/pnl.ts';

/**
 * The profit or loss of one coin as a bar beside zero, gains to the right and losses to the left, on
 * the scale of the whole table, over a grey track as long as that scale. The figure with its sign is always next to it: the colour is never
 * the only cue.
 */
export function PnlBar({
  value,
  scale,
  className,
}: Readonly<{ value: number | null; scale: PnlScale; className?: string }>): JSX.Element {
  const width = value === null ? 0 : Math.max(Math.abs(value) * scale.perUnit, 1);
  const gain = (value ?? 0) >= 0;
  return (
    <span aria-hidden className={cn('relative block', className)}>
      {/* The track: how far the largest profit or loss of the table goes. */}
      <span className="absolute inset-x-0 inset-y-1/4 rounded-xs bg-strong" />
      <span
        className={cn('absolute inset-y-1/4 rounded-xs', gain ? 'bg-gain' : 'bg-loss')}
        style={{ left: `${String(gain ? scale.zero : scale.zero - width)}%`, width: `${String(width)}%` }}
      />
      <span className="absolute inset-y-0 w-px bg-mute" style={{ left: `${String(scale.zero)}%` }} />
    </span>
  );
}
