'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { PointsPlanPage } from '@/components/bots/points-plan.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { Alert } from '@/components/ui.tsx';

function LinkedPlan(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="info">Pick a plan in the Lab.</Alert>;
  return <PointsPlanPage key={id} id={id} />;
}

/** One paper points plan (`/agents/lab/points?id=…`). */
export default function PointsPlanRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <LinkedPlan />
      </Suspense>
    </OperatorOnly>
  );
}
