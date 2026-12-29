'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { TradeIdeaPage } from '@/components/trade-ideas/detail.tsx';
import { TradeIdeas } from '@/components/trade-ideas/list.tsx';

function Shown(): JSX.Element {
  const id = useSearchParams().get('id');
  return id === null ? <TradeIdeas /> : <TradeIdeaPage key={id} id={id} />;
}

/** The trade ideas (Agents 14, ADR 0064): `/agents/lab/ideas`, `?id=…` for one of them. */
export default function TradeIdeasRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Shown />
      </Suspense>
    </OperatorOnly>
  );
}
