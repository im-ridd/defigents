'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { StrategyPage } from '@/components/bots/strategy-page.tsx';
import { Alert } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

function LinkedStrategy(): JSX.Element | null {
  const { tenant } = useSession();
  const params = useSearchParams();
  const id = params.get('id');
  const version = params.get('v');
  if (!tenant) return null;
  if (id === null || version === null) {
    return <Alert tone="info">Pick a strategy in the Bots tab of Agents.</Alert>;
  }
  const key = `${id}@${version}`;
  return <StrategyPage key={key} tenantId={tenant.id} strategy={key} />;
}

/** One strategy of the catalog (`/agents/strategy?id=…&v=…`). */
export default function StrategyRoute(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <LinkedStrategy />
    </Suspense>
  );
}
