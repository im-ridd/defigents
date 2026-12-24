'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { CoinBasketPage } from '@/components/bots/coin-basket.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { Alert } from '@/components/ui.tsx';

function LinkedBasket(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="info">Pick a trial in the Lab.</Alert>;
  return <CoinBasketPage key={id} id={id} />;
}

/** One paper trial of the funding between coins (`/agents/lab/coins?id=…`). */
export default function CoinBasketRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <LinkedBasket />
      </Suspense>
    </OperatorOnly>
  );
}
