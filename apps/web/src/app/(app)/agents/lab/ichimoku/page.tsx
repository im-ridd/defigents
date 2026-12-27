'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { IchimokuPage } from '@/components/bots/ichimoku.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { Alert } from '@/components/ui.tsx';

function LinkedTrial(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="info">Pick a trial in the Lab.</Alert>;
  return <IchimokuPage key={id} id={id} />;
}

/** One paper trial of Ichimoku on many coins (`/agents/lab/ichimoku?id=…`). */
export default function IchimokuRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <LinkedTrial />
      </Suspense>
    </OperatorOnly>
  );
}
