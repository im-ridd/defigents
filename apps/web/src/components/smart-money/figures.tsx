'use client';

import type { MarketSignalView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { longLiquidatedPercent, sharePercent, signalLean, signalText, type SignalLean } from '@/lib/market.ts';
import { tone } from '@/lib/pnl.ts';
import { fractionPercent, plainPercent } from '@/lib/smart-money.ts';
import { cn } from '../ui.tsx';

/**
 * Small figures shared by the tabs of Market (SM-2e), with one colour code: green long or up,
 * red short or down, amber a warning.
 */

/** A signed fraction coloured by its sign ("+4.2%" green). */
export function Change({ value, places = 1 }: Readonly<{ value: string | null; places?: number }>): JSX.Element | null {
  if (value === null) return null;
  return <span className={tone(Number(value))}>{fractionPercent(value, places)}</span>;
}

/** Two sides of one whole as a bar: `percent` is the first one's part, 0 to 100. */
export function TwoSides({
  percent,
  first = 'long',
  thin = false,
}: Readonly<{
  percent: number;
  /** The side the bar starts from: green for the longs, unless they are the ones who lost. */
  first?: 'long' | 'loser';
  thin?: boolean;
}>): JSX.Element {
  const [left, right] = first === 'long' ? ['bg-gain/70', 'bg-loss/70'] : ['bg-loss/70', 'bg-gain/70'];
  return (
    <div className={cn('flex gap-0.5 overflow-hidden rounded-full', thin ? 'h-1.5' : 'h-2')} aria-hidden="true">
      {percent > 0 ? <div className={left} style={{ width: `${String(percent)}%` }} /> : null}
      {percent < 100 ? <div className={cn('flex-1', right)} /> : null}
    </div>
  );
}

/** A share of accounts long as a bar, green for the longs and red for the shorts. */
export function ShareBar({ label, share }: Readonly<{ label: string; share: string | null }>): JSX.Element | null {
  if (share === null) return null;
  return (
    <li className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.75rem] items-center gap-2 text-xs">
      <span className="truncate text-sub">{label}</span>
      <TwoSides percent={sharePercent(share)} />
      <span className="text-right text-sub tabular-nums">{plainPercent(share)}</span>
    </li>
  );
}

/** Liquidations of longs against shorts: one bar, longs in red (forced sales), shorts in green. */
export function LiquidationSplit({
  label,
  longUsd,
  shortUsd,
  format,
}: Readonly<{ label: string; longUsd: string; shortUsd: string; format: (usd: string) => string }>): JSX.Element {
  const long = longLiquidatedPercent({ longUsd, shortUsd }) ?? 0;
  return (
    <li className="space-y-1 text-xs">
      <p className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sub">{label}</span>
        <span className="text-sub tabular-nums">
          <span className="text-loss">{format(longUsd)}</span> · <span className="text-gain">{format(shortUsd)}</span>
        </span>
      </p>
      <TwoSides percent={long} first="loser" thin />
    </li>
  );
}

const LEAN_WORDS: Readonly<Record<SignalLean, { label: string; arrow: string; className: string }>> = {
  up: { label: 'Leans up', arrow: '▲', className: 'bg-gain/10 text-gain' },
  down: { label: 'Leans down', arrow: '▼', className: 'bg-loss/10 text-loss' },
  mixed: { label: 'Mixed', arrow: '◆', className: 'bg-strong text-sub' },
};

/** Which way signals point, as a chip: "▼ Leans down", or only the arrow and a count. */
export function LeanChip({ lean, count }: Readonly<{ lean: SignalLean; count?: number }>): JSX.Element {
  const words = LEAN_WORDS[lean];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
        words.className,
      )}
    >
      <span aria-hidden="true" className="text-tiny">
        {words.arrow}
      </span>
      {count === undefined ? words.label : <span aria-label={`${String(count)} signals, ${words.label}`}>{count}</span>}
    </span>
  );
}

/** The signals of a coin in a list row: their lean and how many, nothing without any. */
export function SignalMark({ signals }: Readonly<{ signals: readonly MarketSignalView[] }>): JSX.Element | null {
  const lean = signalLean(signals);
  return lean === undefined ? null : <LeanChip lean={lean} count={signals.length} />;
}

/** One signal in a list, with the direction it expects. */
export function SignalLine({ signal }: Readonly<{ signal: MarketSignalView }>): JSX.Element {
  return (
    <li className="flex items-start justify-between gap-3 py-2 text-sm">
      <span className="min-w-0 text-ink">{signalText(signal)}</span>
      <LeanChip lean={signal.direction} />
    </li>
  );
}
