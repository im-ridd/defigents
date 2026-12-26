'use client';

import type { MeResponse } from '@defigents/api-contract';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, type JSX, type ReactNode } from 'react';
import { Alert } from '@/components/ui.tsx';
import { api, ApiError } from './api.ts';
import { errorMessage, noteReauthUntil } from './passkeys.ts';
import { clearApiCache, useApiData } from './use-api-data.ts';

interface SessionValue {
  me: MeResponse;
  /** The workspace currently shown (switching between workspaces comes later). */
  tenant: MeResponse['tenants'][number] | undefined;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

function isSignedOut(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

/** Loads the signed-in user; redirects to /login when there is no valid session. */
export function SessionProvider({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const router = useRouter();
  const { data: me, error, reload } = useApiData(api.me, 'me');

  useEffect(() => {
    if (isSignedOut(error)) {
      clearApiCache();
      router.replace('/login');
    }
  }, [error, router]);

  useEffect(() => {
    if (me) noteReauthUntil(me.session.reauthUntil);
  }, [me]);

  const value = useMemo(() => (me ? { me, tenant: me.tenants[0], refresh: reload } : null), [me, reload]);

  // Who is signed in was known a moment ago: a failed reading of it does not take the page away.
  if (me === undefined && error !== undefined && !isSignedOut(error)) {
    return (
      <div className="p-8">
        <Alert tone="error">{errorMessage(error)}</Alert>
      </div>
    );
  }
  if (!value) return <p className="p-8 text-sm text-zinc-500">Loading…</p>;
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
