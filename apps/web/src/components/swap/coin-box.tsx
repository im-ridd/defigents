import type { DepositSwapCoinView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { TokenMark } from '@/components/agents/swap-parts.tsx';
import { cn } from '@/components/ui.tsx';
import { formatAmount } from '@/lib/format.ts';

/** The logo of a coin, its network on the corner. */
export const CoinMark = ({ coin }: Readonly<{ coin: DepositSwapCoinView }>): JSX.Element => (
  <TokenMark row={{ ...coin, chainName: coin.network }} />
);

/** One side of the swap: how much, and the coin with its network, which opens the choice. */
export function CoinBox({
  label,
  caption,
  children,
  coin,
  pickLabel,
  onPick,
}: Readonly<{
  label: ReactNode;
  caption: string;
  children: ReactNode;
  coin: DepositSwapCoinView;
  pickLabel: string;
  onPick: () => void;
}>): JSX.Element {
  return (
    <div className="rounded-xl border border-line bg-raised p-3 nav:bg-page @2xl:p-5">
      <div className="text-sm">{label}</div>
      <div className="mt-1 flex items-center gap-2 @2xl:mt-3">
        {children}
        <button
          type="button"
          aria-label={`${pickLabel}: now ${coin.symbol} on ${coin.network}`}
          onClick={onPick}
          className="flex shrink-0 items-center gap-3 rounded-2xl border border-line bg-raised py-1.5 pr-3 pl-2 text-left hover:border-edge"
        >
          <CoinMark coin={coin} />
          <span className="leading-tight">
            <span className="block text-sm font-semibold text-ink">{coin.symbol}</span>
            <span className="block text-xs text-sub">{coin.network}</span>
          </span>
          <span aria-hidden className="text-sub">
            ▾
          </span>
        </button>
      </div>
      <p className="mt-1 min-h-4 text-xs text-sub tabular-nums">{caption}</p>
    </div>
  );
}

export function FlipButton({
  blocked,
  onFlip,
}: Readonly<{
  /** Why it cannot be turned round; null when it can. */
  blocked: string | null;
  onFlip: () => void;
}>): JSX.Element {
  const label = blocked ?? 'Swap the other way round';
  return (
    <div className="relative z-[1] -my-5 flex justify-center @2xl:-mx-2.5 @2xl:my-0">
      <button
        type="button"
        aria-label={label}
        title={blocked ?? undefined}
        disabled={blocked !== null}
        onClick={onFlip}
        className="grid size-9 place-items-center rounded-xl border-4 border-page bg-strong text-ink transition enabled:hover:bg-edge disabled:text-mute"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-4 @2xl:rotate-90"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
        >
          <path
            d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}

export function ReceivedAmount({ amount, asking }: Readonly<{ amount: string | null; asking: boolean }>): JSX.Element {
  return (
    <output
      htmlFor="deposit-swap-amount"
      aria-busy={asking}
      className={cn(
        'min-w-0 flex-1 truncate text-2xl font-semibold tabular-nums @2xl:text-3xl',
        amount === null ? 'text-mute' : 'text-ink',
        asking && 'animate-pulse',
      )}
    >
      {amount === null ? '0.0' : formatAmount(amount)}
    </output>
  );
}
