'use client';

import type { TradeIdeasResponse } from '@defigents/api-contract';
import { useContext, type JSX } from 'react';
import { CallRow } from '@/components/bots/call-row.tsx';
import { SectionShown } from '@/components/section-shown.ts';
import { api } from '@/lib/api.ts';
import { IDEAS_HREF, splitIdeas } from '@/lib/trade-ideas.ts';
import { count } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';

const POLL_MS = 60_000;

function summaryOf({ open, record }: TradeIdeasResponse): string {
  return `${String(open.length)} open · ${String(record.all.count)} ended · ${String(record.taken.count)} taken, ${String(record.passed.count)} passed`;
}

/** The trade ideas in the Lab: apart from the trials, because here it is the person who decides. */
export function TradeIdeasRow(): JSX.Element | null {
  const { data, reload } = useApiData(api.tradeIdeas, cacheKey('trade-ideas'));
  usePoll(reload, POLL_MS, useContext(SectionShown));
  if (data === undefined) return null;
  const { waiting } = splitIdeas(data.open);
  const names = waiting.map((idea) => `${idea.coin} ${idea.side}`).join(', ');
  return (
    <CallRow
      href={IDEAS_HREF}
      title={waiting.length === 0 ? 'Trade ideas' : `For you: ${count(waiting.length, 'trade idea')} to look at`}
      waiting={waiting.length === 0 ? null : names}
      note={`${summaryOf(data)}. You see the chart and decide: nothing is ordered by itself.`}
      action="Open trade ideas"
    />
  );
}
