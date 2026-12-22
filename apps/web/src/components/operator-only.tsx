'use client';

import type { JSX, ReactNode } from 'react';
import { Alert, Page } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

/** A page of the platform's own account (ADR 0031): for anyone else it does not exist. */
export function OperatorOnly({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { me } = useSession();
  if (me.operator) return <>{children}</>;
  return (
    <Page title="Not found">
      <Alert tone="error">This page does not exist.</Alert>
    </Page>
  );
}
