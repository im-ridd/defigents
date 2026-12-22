'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { MoneyProvider } from '@/lib/money.tsx';
import { useSession } from '@/lib/session.tsx';
import { clearApiCache } from '@/lib/use-api-data.ts';
import { Popover } from './popover.tsx';
import { PnlWarmup } from '@/lib/use-pnl.ts';
import { RefreshButton } from './refresh-button.tsx';
import { ScanNotice, ScanStatusProvider } from './scan-status.tsx';
import { BottomNav, HeaderNav } from './section-nav.tsx';
import { WalletSwitcher } from './wallet-switcher.tsx';

/** Account and settings pages: secondary, so they live in the account menu. */
const ACCOUNT_LINKS = [
  { href: '/wallets', label: 'Manage wallets' },
  { href: '/security', label: 'Security' },
  { href: '/audit', label: 'Activity log' },
] as const;

const INVITE_LINK = { href: '/invites', label: 'Invite people' } as const;
/** The operator's pages (ADR 0031): only for the platform's own account. */
const OPERATOR_LINKS = [
  { href: '/agents/bots', label: 'Bot lab' },
  { href: '/admin', label: 'Admin' },
] as const;

function AccountMenu(): JSX.Element {
  const { me, tenant } = useSession();
  const router = useRouter();
  const links = [...ACCOUNT_LINKS, ...(me.canInvite ? [INVITE_LINK] : []), ...(me.operator ? OPERATOR_LINKS : [])];

  const logout = (): void => {
    clearApiCache();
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
      panelClassName="sm:w-60"
      trigger={
        <>
          <span
            aria-hidden
            className="flex size-6 items-center justify-center rounded-full bg-zinc-800 text-[11px] font-semibold text-zinc-300 sm:hidden"
          >
            {me.user.displayName.slice(0, 1).toUpperCase()}
          </span>
          <span className="hidden max-w-28 truncate sm:inline">{me.user.displayName}</span>
        </>
      }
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

/**
 * Publishes the header's height as `--app-header-h`, so what sticks under it (the Earn tabs) sits
 * right below whatever the header's height is (safe area, wrapped buttons).
 */
function headerHeight(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return undefined;
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    root.style.setProperty('--app-header-h', `${String(element.offsetHeight)}px`);
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
  };
}

export function AppShell({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <MoneyProvider>
      <ScanStatusProvider>
        <div className="min-h-screen">
          <header
            ref={headerHeight}
            className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/80 pt-[env(safe-area-inset-top)] backdrop-blur"
          >
            <div className="mx-auto flex max-w-6xl items-center gap-x-3 px-4 py-3 sm:gap-x-4">
              <Link href="/" className="shrink-0 font-semibold tracking-tight text-zinc-100">
                DeFi<span className="text-emerald-400">Gents</span>
              </Link>
              <Suspense fallback={null}>
                <HeaderNav />
              </Suspense>
              <div className="ml-auto flex min-w-0 items-center gap-2">
                <Suspense fallback={null}>
                  <RefreshButton />
                </Suspense>
                <Suspense fallback={null}>
                  <WalletSwitcher />
                </Suspense>
                <AccountMenu />
              </div>
            </div>
            <ScanNotice />
          </header>
          <main className="mx-auto max-w-6xl px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:py-8">
            {children}
          </main>
          <Suspense fallback={null}>
            <BottomNav />
          </Suspense>
          <Suspense fallback={null}>
            <PnlWarmup />
          </Suspense>
        </div>
      </ScanStatusProvider>
    </MoneyProvider>
  );
}
