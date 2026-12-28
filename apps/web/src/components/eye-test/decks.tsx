'use client';

import type { EyeTestDeckView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { Alert, Card, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { deckHref, resultsHref } from '@/lib/eye-test/links.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { LAB_HREF } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const MAIN = 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400';
const QUIET = 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700';
const LINK = 'inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition';

function DeckCard({ deck }: Readonly<{ deck: EyeTestDeckView }>): JSX.Element {
  const { id, title, question, answered, questions } = deck;
  const done = answered >= questions;
  return (
    <Card title={title} description={question}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-zinc-400 tabular-nums">
          {answered} of {questions} answered
        </span>
        <span className="flex gap-2">
          {answered > 0 ? (
            <Link href={resultsHref(id)} className={`${LINK} ${done ? MAIN : QUIET}`}>
              Results
            </Link>
          ) : null}
          {done ? null : (
            <Link href={deckHref(id)} className={`${LINK} ${MAIN}`}>
              {answered === 0 ? 'Start' : 'Continue'}
            </Link>
          )}
        </span>
      </div>
    </Card>
  );
}

/** The tests there are, and how far each one is. */
export function EyeTestDecks(): JSX.Element {
  const { data, error } = useApiData(api.eyeTestDecks, cacheKey('eye-test-decks'));
  return (
    <Page
      title="Eye test"
      description="Real charts of the past, without the coin or the date; prices start from 100. Decide as if it were now: an answer cannot be changed. You can stop at any time and go on from another device."
      actions={
        <Link href={LAB_HREF} className="text-sm text-zinc-400 hover:text-zinc-100">
          ← Lab
        </Link>
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      {data?.decks.length === 0 ? <Alert tone="info">No test is ready yet.</Alert> : null}
      {data?.decks.map((deck) => (
        <DeckCard key={deck.id} deck={deck} />
      ))}
    </Page>
  );
}
