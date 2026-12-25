import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';

const SHARES = [25, 50, 75, 100] as const;

/** A quarter, a half, three quarters or all: of the margin for an order, of the position to close. */
export function ShareButtons({
  label,
  all,
  pressed,
  onPick,
}: Readonly<{
  label: string;
  /** What the last one reads. */
  all: string;
  pressed: (share: number) => boolean;
  onPick: (share: number) => void;
}>): JSX.Element {
  return (
    <div className="grid grid-cols-4 gap-2" role="group" aria-label={label}>
      {SHARES.map((share) => (
        <button
          key={share}
          type="button"
          aria-pressed={pressed(share)}
          onClick={() => {
            onPick(share);
          }}
          className={cn(
            'rounded-lg px-2 py-2 text-sm font-medium tabular-nums transition',
            pressed(share) ? 'bg-emerald-500/20 text-emerald-200' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700',
          )}
        >
          {share === 100 ? all : `${String(share)}%`}
        </button>
      ))}
    </div>
  );
}
