import type { AccountVenueSlug } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { cn } from '@/components/ui.tsx';
import { avatarColors, chainInitials, chainLogo } from '@/lib/agents-view.ts';

/** A glass card of Agents: dark, translucent, a faint light border. */
export const GLASS =
  'rounded-2xl border border-white/10 bg-zinc-900/50 shadow-[0_1px_0_0_rgba(255,255,255,0.04)_inset] backdrop-blur';

/** A wallet's round avatar: a gradient drawn from its address, its initial on top. */
export function AgentAvatar({
  seed,
  name,
  size = 'md',
}: Readonly<{ seed: string; name: string; size?: 'md' | 'lg' }>): JSX.Element {
  const [from, to] = avatarColors(seed);
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-white/15',
        size === 'lg' ? 'size-14 text-xl' : 'size-10 text-base',
      )}
      style={{ backgroundImage: `linear-gradient(135deg, ${from}, ${to})` }}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

/** An exchange's logo, as round as a wallet's avatar. */
export function VenueLogo({ slug }: Readonly<{ slug: AccountVenueSlug }>): JSX.Element {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small file of ours, nothing to optimise
    <img
      src={`/venues/${slug}.webp`}
      alt=""
      width={40}
      height={40}
      className="size-10 shrink-0 rounded-full bg-zinc-800 ring-2 ring-white/15"
    />
  );
}

/** A network as a small disc: its logo, else its initials. */
export function ChainDot({ chainId, name }: Readonly<{ chainId: string; name: string }>): JSX.Element {
  const logo = chainLogo(chainId);
  if (logo !== undefined) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a small file of ours, nothing to optimise
      <img
        src={logo}
        alt=""
        title={name}
        width={20}
        height={20}
        className="block size-5 shrink-0 rounded-full bg-zinc-800 ring-2 ring-zinc-950"
      />
    );
  }
  return (
    <span
      title={name}
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-zinc-600 text-[9px] font-bold text-white ring-2 ring-zinc-950"
    >
      {chainInitials(name)}
    </span>
  );
}

/** The networks a wallet holds something on, as overlapping discs, then "+3". */
export function ChainStack({
  chains,
  max = 5,
}: Readonly<{ chains: readonly { chainId: string; name: string }[]; max?: number }>): JSX.Element | null {
  if (chains.length === 0) return null;
  const shown = chains.slice(0, max);
  const more = chains.length - shown.length;
  return (
    <span className="flex items-center" aria-label={chains.map((c) => c.name).join(', ')}>
      {shown.map((c, index) => (
        <span key={c.chainId} className={index === 0 ? '' : '-ml-1.5'}>
          <ChainDot chainId={c.chainId} name={c.name} />
        </span>
      ))}
      {more > 0 ? <span className="ml-1.5 text-xs text-zinc-400">+{more}</span> : null}
    </span>
  );
}

/** A chip with a network's disc and name. */
export function ChainChip({ chainId, name }: Readonly<{ chainId: string; name: string }>): JSX.Element {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 py-0.5 pr-2.5 pl-0.5 text-xs text-zinc-200">
      <ChainDot chainId={chainId} name={name} />
      {name}
    </span>
  );
}

/** A round action under the hero (Send, Receive, More), as wallets apps draw them. */
export function ActionButton({
  label,
  icon,
  onClick,
  disabled = false,
  title,
  primary = false,
}: Readonly<{
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string | undefined;
  primary?: boolean;
}>): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="group flex min-w-16 flex-col items-center gap-1.5 text-xs whitespace-nowrap text-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span
        className={cn(
          'flex size-12 items-center justify-center rounded-full transition',
          primary
            ? 'bg-linear-to-br from-emerald-400 to-teal-500 text-zinc-950 group-enabled:group-hover:from-emerald-300'
            : 'border border-white/10 bg-white/10 text-zinc-100 group-enabled:group-hover:bg-white/15',
        )}
      >
        {icon}
      </span>
      {label}
    </button>
  );
}

const ICON = {
  viewBox: '0 0 24 24',
  className: 'size-5',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export function SendIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}

export function ReceiveIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="M17 7 7 17" />
      <path d="M16 17H7V8" />
    </svg>
  );
}

export function SwapIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="M7 4 3 8l4 4" />
      <path d="M3 8h14" />
      <path d="m17 20 4-4-4-4" />
      <path d="M21 16H7" />
    </svg>
  );
}

export function MoreIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </svg>
  );
}

/** A rising line: trading. */
export function TradeIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="m3 17 6-6 4 4 8-8" />
      <path d="M15 7h6v6" />
    </svg>
  );
}

/** Into the account: a tray with an arrow coming down. */
export function DepositIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}

/** Out of the account: a tray with an arrow going up. */
export function WithdrawIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="M12 15V3" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 21h14" />
    </svg>
  );
}

/** Between two balances: arrows going both ways between two bars. */
export function TransferIcon(): JSX.Element {
  return (
    <svg aria-hidden {...ICON}>
      <path d="M3 5v14" />
      <path d="M21 5v14" />
      <path d="M7 9h10" />
      <path d="m14 6 3 3-3 3" />
      <path d="M17 15H7" />
      <path d="m10 12-3 3 3 3" />
    </svg>
  );
}
