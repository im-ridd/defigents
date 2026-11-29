import type { JSX, ReactNode } from 'react';
import { AppShell } from '@/components/app-shell.tsx';
import { SessionProvider } from '@/lib/session.tsx';

/** Every page in this group requires a signed-in user. */
export default function SignedInLayout({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <SessionProvider>
      <AppShell>{children}</AppShell>
    </SessionProvider>
  );
}
