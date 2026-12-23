'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { FundingTrialPage } from '@/components/bots/funding.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { Alert } from '@/components/ui.tsx';

function LinkedTrial(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="info">Pick a trial in the Lab.</Alert>;
  return <FundingTrialPage key={id} id={id} />;
}

/** One paper trial of the funding between exchanges (`/agents/lab/funding?id=…`). */
export default function FundingRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <LinkedTrial />
      </Suspense>
    </OperatorOnly>
  );
}
