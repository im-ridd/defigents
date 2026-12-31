'use client';

import type { TradeIdeaGroup, TradeIdeasResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { InfoButton } from '@/components/sheet.tsx';
import { Alert, Badge, Columns, Empty, Facts, Fold, Folds, Page, Section, type Fact } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { share, splitIdeas, verdictText } from '@/lib/trade-ideas.ts';
import { LAB_HREF } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { IdeaList, Made } from './parts.tsx';

const POLL_MS = 30_000;

function groupFact(label: string, { count, won, average }: TradeIdeaGroup): Fact {
  return {
    label,
    value: average === null ? '—' : <Made result={average} />,
    hint: count === 0 ? 'None ended yet' : `${String(count)} ended, ${share(won, count)} won`,
  };
}

function Record({ record }: Readonly<{ record: TradeIdeasResponse['record'] }>): JSX.Element {
  return (
    <Section title="Does your choice help?" hint="Average result of each idea for every $10 risked, costs included.">
      <Facts
        rows={[
          groupFact('Taken', record.taken),
          groupFact('Passed', record.passed),
          groupFact('Not answered', record.unanswered),
          groupFact('All', record.all),
        ]}
      />
      <p className="mt-3 text-sm text-sub">{verdictText(record)}</p>
    </Section>
  );
}

function Signals({ signals }: Readonly<{ signals: TradeIdeasResponse['signals'] }>): JSX.Element {
  return (
    <Folds>
      <Fold bare title="Where they come from">
        <ul className="divide-y divide-line">
          {signals.map((s) => (
            <li key={s.name} className="flex items-start justify-between gap-3 py-3 text-sm">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 font-medium text-ink">
                  {s.name}
                  {s.toDrop ? <Badge tone="bad">To drop</Badge> : null}
                </span>
                <span className="mt-0.5 block text-xs text-mute">
                  {s.timeframe} candles, {s.coins} coins. In the past: {s.past}.
                </span>
              </span>
              <span className="shrink-0 text-right">
                {s.average === null ? <span className="text-mute">—</span> : <Made result={s.average} />}
                <span className="block text-xs text-mute tabular-nums">{s.count} ended</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-mute">
          The last two only come while Bitcoin is calm. A signal at a loss after 100 ideas is dropped.
        </p>
      </Fold>
    </Folds>
  );
}

function Ideas({ data }: Readonly<{ data: TradeIdeasResponse }>): JSX.Element {
  const { waiting, followed } = splitIdeas(data.open);
  return (
    <Columns
      side={
        <>
          <Record record={data.record} />
          <Signals signals={data.signals} />
        </>
      }
    >
      <Section title="Your call" hint="Choose before the time is up: later the price has moved on.">
        {waiting.length === 0 ? (
          <Empty>Nothing now. A message on Telegram tells you when there is.</Empty>
        ) : (
          <IdeaList ideas={waiting} />
        )}
      </Section>
      {followed.length === 0 ? null : (
        <Section title="Open">
          <IdeaList ideas={followed} />
        </Section>
      )}
      {data.ended.length === 0 ? null : (
        <Folds>
          <Fold bare title="Ended" hint="The last ones, with what each made for $10 risked.">
            <IdeaList ideas={data.ended} />
          </Fold>
        </Folds>
      )}
    </Columns>
  );
}

/** Every trade idea, and whether the choices made on them add anything (Agents 14). */
export function TradeIdeas(): JSX.Element {
  const { data, error, reload } = useApiData(api.tradeIdeas, cacheKey('trade-ideas'));
  usePoll(reload, POLL_MS, true);
  return (
    <Page
      title="Trade ideas"
      width="full"
      info={
        <InfoButton title="Trade ideas">
          <p>
            Trades worth a look, by fixed rules. You see the chart and decide by hand: nothing is ordered without your
            passkey.
          </p>
          <p>Each idea is followed to its end the same way, taken or not.</p>
        </InfoButton>
      }
      back={{ href: LAB_HREF, label: 'Lab' }}
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data === undefined && error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
      {data === undefined ? null : <Ideas data={data} />}
    </Page>
  );
}
