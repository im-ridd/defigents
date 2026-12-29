'use client';

import type { TradeIdeasResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useContext, type JSX } from 'react';
import { SectionShown } from '@/components/section-shown.ts';
import { SectionTitle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { IDEAS_HREF, splitIdeas } from '@/lib/trade-ideas.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';

const POLL_MS = 60_000;

function summaryOf({ open, record }: TradeIdeasResponse): string {
  return `${String(open.length)} open · ${String(record.all.count)} ended · ${String(record.taken.count)} taken, ${String(record.passed.count)} passed`;
}

/** The trade ideas in the Lab: apart from the trials, because here it is the person who decides. */
export function TradeIdeasSection(): JSX.Element | null {
  const { data, reload } = useApiData(api.tradeIdeas, cacheKey('trade-ideas'));
  usePoll(reload, POLL_MS, useContext(SectionShown));
  if (data === undefined) return null;
  const { waiting } = splitIdeas(data.open);
  return (
    <section>
      <SectionTitle
        title="Your call"
        hint="Trades worth a look: you see the chart and decide. Nothing is ordered by itself."
      />
      <Link
        href={IDEAS_HREF}
        className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900 sm:p-5"
      >
        <span className="min-w-0">
          <span className="block font-semibold text-zinc-100">Trade ideas</span>
          <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">{summaryOf(data)}</span>
          {waiting.length === 0 ? null : (
            <span className="mt-1 block text-xs font-medium text-amber-300">
              Waiting for you: {waiting.map((idea) => `${idea.coin} ${idea.side}`).join(', ')}
            </span>
          )}
        </span>
        <span aria-hidden className="text-zinc-500">
          ›
        </span>
      </Link>
    </section>
  );
}
