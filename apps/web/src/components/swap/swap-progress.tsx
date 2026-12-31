import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { cn } from '@/components/ui.tsx';
import { amountOf } from '@/lib/deposit-swap.ts';
import { comesBack, swapReach, type StepState, type SwapReach, type SwapStep } from '@/lib/swap-steps.ts';
import { CoinMark } from './coin-box.tsx';

export type KnownSwap = Readonly<{ swap: DepositSwapView; sell: DepositSwapCoinView; buy: DepositSwapCoinView }>;

const FILL: Readonly<Record<SwapReach['tone'], string>> = {
  moving: 'bg-accent',
  good: 'bg-gain',
  warning: 'bg-warn',
};

/** How far the coins are between the two ends; while they move, a point beats where they are. */
export function ReachBar({ swap, className }: Readonly<{ swap: DepositSwapView; className?: string }>): JSX.Element {
  const { percent, tone } = swapReach(swap);
  const moving = !swap.status.over && percent > 0;
  return (
    <span aria-hidden className={cn('relative block h-1 rounded-full bg-strong', className)}>
      <span
        className={cn('absolute inset-y-0 left-0 rounded-full transition-[width] duration-700', FILL[tone])}
        style={{ width: `${String(percent)}%` }}
      />
      {moving ? (
        <span
          className={cn(
            'absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[left] duration-700 motion-safe:animate-pulse',
            FILL[tone],
          )}
          style={{ left: `${String(percent)}%` }}
        />
      ) : null}
    </span>
  );
}

function End({ coin, amount }: Readonly<{ coin: DepositSwapCoinView; amount: string }>): JSX.Element {
  return (
    <div className="flex w-28 shrink-0 flex-col items-center text-center sm:w-36">
      <CoinMark coin={coin} />
      <p className="mt-2.5 text-sm font-medium text-ink tabular-nums">{amount}</p>
      <p className="text-xs text-sub">{coin.network}</p>
    </div>
  );
}

/** What stands at the far end: what arrived, or about what will. Of a swap that comes back only the coin. */
function farEnd({ swap, buy }: KnownSwap): string {
  if (comesBack(swap)) return buy.symbol;
  const { delivered } = swap.status;
  return delivered === null ? `≈ ${amountOf(swap.expectedBuy, buy)}` : amountOf(delivered, buy);
}

/** The swap at a glance, the same from the first moment to the last: the two coins and the way between them. */
export function SwapTrack(known: KnownSwap): JSX.Element {
  const { swap, sell, buy } = known;
  return (
    <div className="flex items-start">
      <End coin={sell} amount={amountOf(swap.sellAmount, sell)} />
      <ReachBar swap={swap} className="mt-3.5 min-w-8 flex-1" />
      <End coin={buy} amount={farEnd(known)} />
    </div>
  );
}

const MARKS: Readonly<Record<StepState, string>> = {
  done: 'bg-accent/15 text-accent',
  now: 'border-2 border-accent',
  wrong: 'bg-warn/15 text-warn',
  next: 'border border-edge',
};

function Mark({ state }: Readonly<{ state: StepState }>): JSX.Element {
  return (
    <span aria-hidden className={cn('grid size-6 place-items-center rounded-full text-xs font-semibold', MARKS[state])}>
      {state === 'done' ? '✓' : null}
      {state === 'wrong' ? '!' : null}
      {state === 'now' ? <span className="size-2 rounded-full bg-accent motion-safe:animate-pulse" /> : null}
    </span>
  );
}

const TITLES: Readonly<Record<StepState, string>> = {
  done: 'text-ink',
  now: 'font-medium text-ink',
  wrong: 'font-medium text-warn',
  next: 'text-mute',
};

function StepLink({ link }: Pick<SwapStep, 'link'>): JSX.Element | null {
  if (link === null) return null;
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="shrink-0 text-xs text-accent hover:text-ink"
    >
      {link.label} ↗
    </a>
  );
}

/**
 * The steps one under the other; `now` is what there is to do or to know at the step the swap is on. It takes the
 * whole width, under its step and out of the line of the marks: an address has to stand in the middle, also on a phone.
 */
export function StepList({ steps, now }: Readonly<{ steps: readonly SwapStep[]; now?: ReactNode }>): JSX.Element {
  return (
    <ol>
      {steps.map(({ id, state, title, notes, link }, index) => (
        <li key={id} aria-current={state === 'now' ? 'step' : undefined}>
          <div className="flex gap-3">
            <span className="flex flex-col items-center">
              <Mark state={state} />
              {index === steps.length - 1 ? null : (
                <span aria-hidden className={cn('w-px flex-1', state === 'done' ? 'bg-accent/40' : 'bg-line')} />
              )}
            </span>
            <div className="min-w-0 flex-1 pb-5">
              <div className="flex items-baseline justify-between gap-3">
                <p className={cn('text-sm leading-6', TITLES[state])}>{title}</p>
                <StepLink link={link} />
              </div>
              {notes.map((note) => (
                <p key={note} className="text-xs text-sub">
                  {note}
                </p>
              ))}
            </div>
          </div>
          {state === 'now' || state === 'wrong' ? <div className="pt-1 pb-6 empty:hidden">{now}</div> : null}
        </li>
      ))}
    </ol>
  );
}
