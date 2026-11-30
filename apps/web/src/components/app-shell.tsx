'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type JSX, type ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { useSession } from '@/lib/session.tsx';
import { Button, cn } from './ui.tsx';

const NAV = [
  { href: '/', label: 'Portfolio' },
  { href: '/wallets', label: 'Wallets' },
  { href: '/security', label: 'Security' },
  { href: '/audit', label: 'Activity log' },
] as const;

export function AppShell({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { me, tenant } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  const logout = async (): Promise<void> => {
    setLeaving(true);
    try {
      await api.logout();
    } finally {
      router.replace('/login');
    }
  };

  return (
    <div className="min-h-screen">
      <header className="border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
          <Link href="/" className="font-semibold tracking-tight text-zinc-100">
            DeFi<span className="text-emerald-400">Gents</span>
          </Link>
          <nav className="flex gap-1">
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
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="text-zinc-400">
              {me.user.displayName}
              {tenant ? <span className="text-zinc-600"> · {tenant.name}</span> : null}
            </span>
            <Button variant="ghost" busy={leaving} onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </div>
  );
}
