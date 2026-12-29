'use client';

import type { TradeIdeaGroup, TradeIdeasResponse } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { Alert, Badge, Card, Fold, Page, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { share, splitIdeas, verdictText } from '@/lib/trade-ideas.ts';
import { LAB_HREF } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { IdeaList, Made } from './parts.tsx';

const POLL_MS = 30_000;

function Group({ label, group }: Readonly<{ label: string; group: TradeIdeaGroup }>): JSX.Element {
  const { count, won, average } = group;
  return (
    <Stat
      label={label}
      value={average === null ? '—' : <Made result={average} />}
      hint={count === 0 ? 'None ended yet' : `${String(count)} ended, ${share(won, count)} won`}
    />
  );
}

function Record({ record }: Readonly<{ record: TradeIdeasResponse['record'] }>): JSX.Element {
  return (
    <Card
      title="Does your choice help?"
      description="Average result of each idea for every $10 risked, costs included."
    >
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Group label="Taken" group={record.taken} />
        <Group label="Passed" group={record.passed} />
        <Group label="Not answered" group={record.unanswered} />
        <Group label="All" group={record.all} />
      </div>
      <p className="mt-3 text-sm text-zinc-400">{verdictText(record)}</p>
    </Card>
  );
}

function Signals({ signals }: Readonly<{ signals: TradeIdeasResponse['signals'] }>): JSX.Element {
  return (
    <Fold title="Where they come from" hint="Three signals with fixed rules, and what each one made so far.">
      <ul className="divide-y divide-zinc-800">
        {signals.map((s) => (
          <li key={s.name} className="flex items-start justify-between gap-3 py-3 text-sm">
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2 font-medium text-zinc-100">
                {s.name}
                {s.toDrop ? <Badge tone="bad">To drop</Badge> : null}
              </span>
              <span className="mt-0.5 block text-xs text-zinc-500">
                {s.timeframe} candles, {s.coins} coins. In the past: {s.past}.
              </span>
            </span>
            <span className="shrink-0 text-right">
              {s.average === null ? <span className="text-zinc-500">—</span> : <Made result={s.average} />}
              <span className="block text-xs text-zinc-500 tabular-nums">{s.count} ended</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-zinc-500">
        The last two only come while Bitcoin is calm. A signal at a loss after 100 ideas is dropped.
      </p>
    </Fold>
  );
}

function Ideas({ data }: Readonly<{ data: TradeIdeasResponse }>): JSX.Element {
  const { waiting, followed } = splitIdeas(data.open);
  return (
    <>
      <Card title="Your call" description="Choose before the time is up: later the price has moved on.">
        {waiting.length === 0 ? (
          <p className="text-sm text-zinc-500">Nothing now. A message on Telegram tells you when there is.</p>
        ) : (
          <IdeaList ideas={waiting} />
        )}
      </Card>
      {followed.length === 0 ? null : (
        <Card title="Open" description="Followed to their end, whatever you chose.">
          <IdeaList ideas={followed} />
        </Card>
      )}
      <Record record={data.record} />
      <Signals signals={data.signals} />
      {data.ended.length === 0 ? null : (
        <Fold title="Ended" hint="The last ones, with what each made for $10 risked.">
          <IdeaList ideas={data.ended} />
        </Fold>
      )}
    </>
  );
}

/** Every trade idea, and whether the choices made on them add anything (Agents 14). */
export function TradeIdeas(): JSX.Element {
  const { data, error, reload } = useApiData(api.tradeIdeas, cacheKey('trade-ideas'));
  usePoll(reload, POLL_MS, true);
  return (
    <Page
      title="Trade ideas"
      description="Trades worth a look, by fixed rules. You see the chart and decide by hand: nothing is ordered without your passkey. Each idea is followed to its end the same way, taken or not."
      actions={
        <Link href={LAB_HREF} className="text-sm text-zinc-400 hover:text-zinc-100">
          ← Lab
        </Link>
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      {data === undefined ? null : <Ideas data={data} />}
    </Page>
  );
}
