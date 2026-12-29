'use client';

import type { EyeTestDeckView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { SectionTitle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { EYE_TEST_HREF } from '@/lib/eye-test/links.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

function progressOf(decks: readonly EyeTestDeckView[]): string {
  const real = decks.filter((x) => !x.practice);
  return real.map((x) => `${x.title}: ${String(x.answered)} of ${String(x.questions)}`).join(' · ');
}

/** The Eye test in the Lab: apart from the trials, because here it is the person who decides. */
export function EyeTestSection(): JSX.Element | null {
  const { data } = useApiData(api.eyeTestDecks, cacheKey('eye-test-decks'));
  if (data === undefined || data.decks.length === 0) return null;
  return (
    <section>
      <SectionTitle title="Your eye" hint="You decide, on real charts of the past with the coin and the date hidden." />
      <Link
        href={EYE_TEST_HREF}
        className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-panel p-4 transition hover:border-edge hover:bg-raised sm:p-5"
      >
        <span className="min-w-0">
          <span className="block font-semibold text-ink">Eye test</span>
          <span className="mt-0.5 block text-xs text-sub tabular-nums">{progressOf(data.decks)}</span>
        </span>
        <span aria-hidden className="text-mute">
          ›
        </span>
      </Link>
    </section>
  );
}
