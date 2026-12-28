'use client';

import type { EyeTestDeckView, EyeTestQuestionResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { Alert } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { EYE_TEST_HREF, resultsHref } from '@/lib/eye-test/links.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useApiData } from '@/lib/use-api-data.ts';
import { EyeTestQuestionView } from './question.tsx';

type Read = EyeTestQuestionResponse | undefined;
const watched = (x: Read): number => x?.question?.waitedMinutes ?? -1;

/** The newest of the two: a wait answers with the same question, a little later. */
function newest(read: Read, waited: Read): Read {
  const same = read?.question?.number === waited?.question?.number;
  return same && watched(waited) > watched(read) ? waited : read;
}

function Finished({ deck }: Readonly<{ deck: EyeTestDeckView }>): JSX.Element {
  return (
    <div className="grid flex-1 place-content-center gap-4 p-6 text-center">
      <p className="text-lg font-semibold">All {deck.questions} questions answered</p>
      <Link
        href={resultsHref(deck.id)}
        className="rounded-lg bg-emerald-500 px-4 py-3 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
      >
        See the results
      </Link>
    </div>
  );
}

/** The questions take the whole screen: a chart needs the room, and no bar of the app is there to be hit by mistake. */
export function EyeTestScreen({ deckId }: Readonly<{ deckId: string }>): JSX.Element {
  const load = useCallback(() => api.eyeTestQuestion(deckId), [deckId]);
  // Without a cache: an old question would show for a moment.
  const { data, error, reload } = useApiData(load);
  const [waited, setWaited] = useState<EyeTestQuestionResponse>();
  const shown = newest(data, waited);

  let content: ReactNode;
  if (shown === undefined) {
    content = error === undefined ? <p className="p-4 text-sm text-zinc-500">Loading…</p> : null;
  } else if (shown.question === null) {
    content = <Finished deck={shown.deck} />;
  } else {
    const { deck, question } = shown;
    const { number, waitedMinutes } = question;
    content = (
      <EyeTestQuestionView
        key={number}
        deck={deck}
        question={question}
        onWaited={async (minutes) => {
          setWaited(await api.eyeTestWait(deckId, { question: number, waitedMinutes, minutes }));
        }}
        onNext={reload}
      />
    );
  }
  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-zinc-950 pt-[env(safe-area-inset-top)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-1 text-sm">
        <Link
          href={EYE_TEST_HREF}
          className="grid min-h-11 min-w-11 place-items-center text-zinc-400 hover:text-zinc-100"
        >
          <span aria-hidden>✕</span>
          <span className="sr-only">Close the test</span>
        </Link>
        <h1 className="min-w-0 flex-1 truncate font-medium">{shown?.deck.title ?? 'Eye test'}</h1>
        {shown === undefined ? null : (
          <span className="px-3 text-zinc-400 tabular-nums">
            {Math.min((shown.question?.number ?? shown.deck.questions) + 1, shown.deck.questions)} /{' '}
            {shown.deck.questions}
          </span>
        )}
      </header>
      {error === undefined ? null : (
        <div className="p-3">
          <Alert tone="error">{errorMessage(error)}</Alert>
        </div>
      )}
      {content}
    </div>
  );
}
