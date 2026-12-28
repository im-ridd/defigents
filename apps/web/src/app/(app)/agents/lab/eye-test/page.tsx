'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { EyeTestDecks } from '@/components/eye-test/decks.tsx';
import { EyeTestResults } from '@/components/eye-test/results.tsx';
import { EyeTestScreen } from '@/components/eye-test/screen.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';

function Shown(): JSX.Element {
  const params = useSearchParams();
  const deck = params.get('deck');
  if (deck === null) return <EyeTestDecks />;
  if (params.get('view') === 'results') return <EyeTestResults key={deck} deckId={deck} />;
  return <EyeTestScreen key={deck} deckId={deck} />;
}

/** The Eye test (ADR 0061): `/agents/lab/eye-test`, `?deck=…` for its questions, `&view=results` for its results. */
export default function EyeTestRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <Shown />
      </Suspense>
    </OperatorOnly>
  );
}
