'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { JSX } from 'react';
import { useSession } from '@/lib/session.tsx';
import { sectionHref, useNavWallet } from '@/lib/wallet-scope.ts';
import { cn } from './ui.tsx';

/** Outline icons, 24×24, drawn with the text colour. */
const ICON_PATHS = {
  portfolio: ['M21 12A9 9 0 1 1 12 3v9z', 'M15 3.5A9 9 0 0 1 20.5 9H15z'],
  agents: ['M5 8h14v11H5z', 'M12 8V4', 'M10 4h4', 'M9.5 13v1', 'M14.5 13v1', 'M2 13v3', 'M22 13v3'],
  earn: ['M12 21v-9', 'M12 12C12 7 9 4 4 4c0 5 3 8 8 8z', 'M12 15c0-4 3-7 8-7 0 4-3 7-8 7z'],
  swap: ['M7 4v16', 'M7 20l-3-3', 'M7 20l3-3', 'M17 20V4', 'M17 4l-3 3', 'M17 4l3 3'],
  smartMoney: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
} as const;

type Icon = keyof typeof ICON_PATHS;

/** Main sections. */
const SECTIONS: readonly { href: string; label: string; icon: Icon; operator?: boolean }[] = [
  { href: '/', label: 'Portfolio', icon: 'portfolio' },
  // Managed wallets and their bots (ADR 0040): Activity left the bar, it opens from the home and a coin.
  { href: '/agents', label: 'Agents', icon: 'agents' },
  // Swaps with a deposit address (ADR 0056): only the operator sees them until they open to everyone.
  { href: '/swap', label: 'Swap', icon: 'swap', operator: true },
  { href: '/earn', label: 'Earn', icon: 'earn' },
  // Other people's wallets (ADR 0032): not scoped by the wallet switcher.
  { href: '/smart-money', label: 'Smart Money', icon: 'smartMoney' },
];

function SectionIcon({ icon }: Readonly<{ icon: Icon }>): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICON_PATHS[icon].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Pages that belong to a section without being under its address: a card of the airdrops is in Earn. */
const PAGES_OF: Readonly<Record<string, readonly string[]>> = {
  '/': ['/analytics', '/coin', '/activity'],
  '/earn': ['/airdrops'],
};

/** Whether `page` is `base` or something under it; everything is under the home, which counts only for itself. */
const isUnder = (page: string, base: string): boolean => page === base || (base !== '/' && page.startsWith(`${base}/`));

/** Section links keep the wallet picked in the switcher. Needs a Suspense boundary above it. */
function useSections(): { href: string; label: string; icon: Icon; active: boolean }[] {
  const pathname = usePathname();
  const wallet = useNavWallet();
  const { me } = useSession();
  return SECTIONS.filter((s) => s.operator !== true || me.operator).map((s) => ({
    ...s,
    href: sectionHref(wallet, s.href),
    active: [s.href, ...(PAGES_OF[s.href] ?? [])].some((base) => isUnder(pathname, base)),
  }));
}

/** Sections in the header, from the small breakpoint up. */
export function HeaderNav(): JSX.Element {
  return (
    <nav aria-label="Sections" className="hidden gap-1 sm:flex">
      {useSections().map((item) => (
        <Link
          key={item.label}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
          className={cn(
            'rounded-md px-3 py-1.5 text-sm',
            item.active ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** Sections as a tab bar at the bottom of the screen, on phones only (thumb reach). */
export function BottomNav(): JSX.Element {
  const sections = useSections();
  return (
    <nav
      aria-label="Sections"
      className="fixed inset-x-0 bottom-0 z-10 border-t border-zinc-800 bg-zinc-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
    >
      <ul className="grid auto-cols-fr grid-flow-col">
        {sections.map((item) => (
          <li key={item.label}>
            <Link
              href={item.href}
              aria-current={item.active ? 'page' : undefined}
              className={cn(
                'flex flex-col items-center gap-1 py-2 text-[11px] font-medium',
                item.active ? 'text-emerald-400' : 'text-zinc-400 active:text-zinc-100',
              )}
            >
              <SectionIcon icon={item.icon} />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
