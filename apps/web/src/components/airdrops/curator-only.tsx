'use client';

import type { JSX, ReactNode } from 'react';
import { Alert, Page } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

/** The curation pages exist only for the platform's own account (ADR 0031): anyone else finds nothing. */
export function CuratorOnly({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { me } = useSession();
  if (!me.operator) {
    return (
      <Page title="Not found">
        <Alert tone="error">This page does not exist.</Alert>
      </Page>
    );
  }
  return <>{children}</>;
}
