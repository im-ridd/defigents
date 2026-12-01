'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { Popover } from './popover.tsx';
import { cn } from './ui.tsx';
import { WalletSwitcher } from './wallet-switcher.tsx';

/** Main sections. DeFi positions and airdrops join here in the next phases. */
const NAV = [
  { href: '/', label: 'Portfolio' },
  { href: '/activity', label: 'Activity' },
  { href: '/earn', label: 'Earn' },
] as const;

/** Account and settings pages: secondary, so they live in the account menu. */
const ACCOUNT_LINKS = [
  { href: '/wallets', label: 'Manage wallets' },
  { href: '/security', label: 'Security' },
  { href: '/audit', label: 'Activity log' },
] as const;

const INVITE_LINK = { href: '/invites', label: 'Invite people' } as const;

function AccountMenu(): JSX.Element {
  const { me, tenant } = useSession();
  const router = useRouter();
  const links = me.canInvite ? [...ACCOUNT_LINKS, INVITE_LINK] : ACCOUNT_LINKS;

  const logout = (): void => {
    api
      .logout()
      .catch(() => undefined)
      .finally(() => {
        router.replace('/login');
      });
  };

  return (
    <Popover
      label="Account menu"
      panelClassName="w-60"
      trigger={<span className="max-w-28 truncate">{me.user.displayName}</span>}
    >
      {(close) => (
        <div className="text-sm">
          <p className="px-3 py-2 text-xs text-zinc-500">
            {me.user.displayName}
            {tenant ? ` · ${tenant.name}` : ''}
          </p>
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={close}
              className="block rounded-lg px-3 py-2 text-zinc-200 hover:bg-zinc-900"
            >
              {link.label}
            </Link>
          ))}
          <div className="my-1 border-t border-zinc-800" />
          <button
            type="button"
            onClick={logout}
            className="block w-full rounded-lg px-3 py-2 text-left text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            Sign out
          </button>
        </div>
      )}
    </Popover>
  );
}

export function AppShell({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const pathname = usePathname();

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-x-4 px-4 py-3">
          <Link href="/" className="font-semibold tracking-tight text-zinc-100">
            DeFi<span className="text-emerald-400">Gents</span>
          </Link>
          <nav className="hidden gap-1 sm:flex">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm',
                  pathname === item.href ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
                )}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Suspense fallback={null}>
              <WalletSwitcher />
            </Suspense>
            <AccountMenu />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}
