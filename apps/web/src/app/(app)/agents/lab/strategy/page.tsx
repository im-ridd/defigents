'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { StrategyTrialPage } from '@/components/bots/strategy-trial.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { Alert } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

function LinkedStrategy(): JSX.Element | null {
  const { tenant } = useSession();
  const params = useSearchParams();
  const [id, version] = [params.get('id'), params.get('v')];
  if (!tenant) return null;
  if (id === null || version === null) return <Alert tone="info">Pick a strategy in the Lab.</Alert>;
  const key = `${id}@${version}`;
  return <StrategyTrialPage key={key} tenantId={tenant.id} strategy={key} />;
}

/** One strategy's version on trial (`/agents/lab/strategy?id=…&v=…`). */
export default function StrategyTrialRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <LinkedStrategy />
      </Suspense>
    </OperatorOnly>
  );
}
