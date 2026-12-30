'use client';

import type { EyeTestDeckView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { api } from '@/lib/api.ts';
import { EYE_TEST_HREF } from '@/lib/eye-test/links.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

function progressOf(decks: readonly EyeTestDeckView[]): string {
  const real = decks.filter((x) => !x.practice);
  return real.map((x) => `${x.title}: ${String(x.answered)} of ${String(x.questions)}`).join(' · ');
}

/** The Eye test in the Lab, a line like the folded groups: here it is the person who decides. */
export function EyeTestRow(): JSX.Element | null {
  const { data } = useApiData(api.eyeTestDecks, cacheKey('eye-test-decks'));
  if (data === undefined || data.decks.length === 0) return null;
  return (
    <Link href={EYE_TEST_HREF} className="flex items-center justify-between gap-3 py-4 hover:opacity-80">
      <span className="min-w-0">
        <span className="block text-base font-semibold text-ink">Eye test</span>
        <span className="mt-0.5 block text-sm text-sub">
          You decide, on real charts of the past with the coin and the date hidden.
        </span>
        <span className="mt-0.5 block text-xs text-mute tabular-nums">{progressOf(data.decks)}</span>
      </span>
      <span aria-hidden className="shrink-0 text-mute">
        ›
      </span>
    </Link>
  );
}
