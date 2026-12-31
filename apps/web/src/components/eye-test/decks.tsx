'use client';

import type { EyeTestDeckView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { InfoButton } from '@/components/sheet.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { deckHref, resultsHref } from '@/lib/eye-test/links.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { LAB_HREF } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

const MAIN = 'bg-ink text-page hover:bg-white';
const QUIET = 'bg-strong text-ink hover:bg-edge';
const LINK = 'inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition';

function DeckRow({ deck }: Readonly<{ deck: EyeTestDeckView }>): JSX.Element {
  const { id, title, question, answered, questions } = deck;
  const done = answered >= questions;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
      <div className="min-w-0 text-sm">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        <p className="mt-0.5 text-sub">{question}</p>
        <p className="mt-0.5 text-xs text-mute tabular-nums">
          {answered} of {questions} answered
        </p>
      </div>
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
    </li>
  );
}

/** The tests there are, and how far each one is. */
export function EyeTestDecks(): JSX.Element {
  const { data, error } = useApiData(api.eyeTestDecks, cacheKey('eye-test-decks'));
  return (
    <Page
      title="Eye test"
      info={
        <InfoButton title="Eye test">
          <p>Real charts of the past, without the coin or the date; prices start from 100.</p>
          <p>
            Decide as if it were now: an answer cannot be changed. You can stop at any time and go on from another
            device.
          </p>
        </InfoButton>
      }
      back={{ href: LAB_HREF, label: 'Lab' }}
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data === undefined && error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
      {data?.decks.length === 0 ? <Alert tone="info">No test is ready yet.</Alert> : null}
      {data === undefined || data.decks.length === 0 ? null : (
        <ul className="divide-y divide-line border-y border-line">
          {data.decks.map((deck) => (
            <DeckRow key={deck.id} deck={deck} />
          ))}
        </ul>
      )}
    </Page>
  );
}
