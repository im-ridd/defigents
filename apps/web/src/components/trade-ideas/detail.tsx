'use client';

import type { TradeIdeaChoice, TradeIdeaDetail, TradeIdeaView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { SideBadge } from '@/components/bots/held-coins.tsx';
import { CandleChart } from '@/components/candle-chart.tsx';
import { Alert, Button, Card, Page, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import {
  choiceText,
  endingText,
  fromEntry,
  ideaLevels,
  ideaMarks,
  IDEAS_HREF,
  sizeForTen,
  timeLeft,
} from '@/lib/trade-ideas.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useKeyedAction, type KeyedAction } from '@/lib/use-keyed-action.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { OrderFromIdea } from './order.tsx';
import { Made } from './parts.tsx';

const POLL_MS = 30_000;

function Plan({ detail }: Readonly<{ detail: TradeIdeaDetail }>): JSX.Element {
  const { idea, stopNow, price } = detail;
  const { entry, stop, target } = idea;
  const hasMoved = formatPrice(stopNow) !== formatPrice(stop);
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      <Stat label="Entry" value={formatPrice(entry)} hint="The close that gave the signal" />
      <Stat
        label="Stop"
        value={formatPrice(stopNow)}
        hint={hasMoved ? `Started at ${formatPrice(stop)}` : `${fromEntry(stop, entry)} from the entry`}
      />
      <Stat
        label="Target"
        value={target === null ? 'None' : formatPrice(target)}
        hint={target === null ? 'The stop follows the price' : `${fromEntry(target, entry)} from the entry`}
      />
      <Stat
        label={idea.end === null ? 'Now' : 'Closed at'}
        value={closing(idea, price)}
        hint={idea.end === null ? nowHint(idea, price) : endingText(idea.end.ending)}
      />
    </div>
  );
}

function closing(idea: TradeIdeaView, price: string | null): string {
  if (idea.end !== null) return formatPrice(idea.end.price);
  return price === null ? '—' : formatPrice(price);
}

const nowHint = ({ entry }: TradeIdeaView, price: string | null): string =>
  price === null ? 'It cannot be read right now' : `${fromEntry(price, entry)} from the entry, on Hyperliquid`;

function Reasons({ title, reasons }: Readonly<{ title: string; reasons: readonly string[] }>): JSX.Element {
  return (
    <div>
      <h3 className="text-xs font-medium tracking-wide text-zinc-400 uppercase">{title}</h3>
      {reasons.length === 0 ? (
        <p className="mt-1 text-sm text-zinc-500">Nothing in particular</p>
      ) : (
        <ul className="mt-1 space-y-1 text-sm text-zinc-200">
          {reasons.map((reason) => (
            <li key={reason} className="first-letter:uppercase">
              {reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CLOSED: Readonly<Record<'moved' | 'over', string>> = {
  moved: 'The price has moved too far from the entry: this is no longer the trade that was measured.',
  over: 'The time to choose is over: it counts as not answered.',
};

function Decision({ detail, action }: Readonly<{ detail: TradeIdeaDetail; action: KeyedAction }>): JSX.Element {
  const { idea, timing } = detail;
  const choose = (choice: TradeIdeaChoice): void => {
    action.act(choice, () => api.chooseTradeIdea(idea.id, choice));
  };
  if (idea.choice !== null) {
    return (
      <p className="text-sm text-zinc-300">
        <span className="font-medium text-zinc-100">{choiceText(idea)}.</span>{' '}
        {idea.end === null ? 'It is followed to its end, with or without a real order.' : null}
      </p>
    );
  }
  if (timing !== 'open') return <p className="text-sm text-zinc-400">{CLOSED[timing]}</p>;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:max-w-md">
        <Button
          busy={action.busy === 'take'}
          disabled={action.busy !== null}
          onClick={() => {
            choose('take');
          }}
        >
          I’d take it
        </Button>
        <Button
          variant="secondary"
          busy={action.busy === 'pass'}
          disabled={action.busy !== null}
          onClick={() => {
            choose('pass');
          }}
        >
          Pass
        </Button>
      </div>
      <p className="text-xs text-zinc-500">
        {timeLeft(idea.decideBy)} left. It cannot be changed later. If you take it, you can then order it for real, or
        not.
      </p>
    </div>
  );
}

function Idea({ detail, action }: Readonly<{ detail: TradeIdeaDetail; action: KeyedAction }>): JSX.Element {
  const { idea, what, inFavour, against, past, candles } = detail;
  return (
    <>
      <Card title={idea.headline} description={what} actions={<SideBadge side={idea.side} />}>
        <CandleChart
          candles={candles}
          busy={false}
          format={(value) => formatPrice(String(value))}
          levels={ideaLevels(detail)}
          marks={ideaMarks(detail)}
        />
        {detail.range === null ? null : (
          <p className="mt-2 text-xs text-sky-400">Blue lines: the range it came out of.</p>
        )}
      </Card>
      {idea.end === null ? null : (
        <Alert tone="info">
          {endingText(idea.end.ending)}: <Made result={idea.end.result} /> for every $10 risked, costs included.
        </Alert>
      )}
      <Card title="Your call">
        {action.error === null ? null : <Alert tone="error">{action.error}</Alert>}
        <Decision detail={detail} action={action} />
      </Card>
      {idea.choice === 'take' && idea.end === null ? <OrderFromIdea detail={detail} /> : null}
      <Plan detail={detail} />
      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
          <Reasons title="For" reasons={inFavour} />
          <Reasons title="Against" reasons={against} />
        </div>
        <p className="mt-4 text-sm text-zinc-400">In the past: {past}.</p>
        {idea.end === null ? (
          <p className="mt-1 text-sm text-zinc-400">
            {idea.choice === null
              ? `To risk $10 the position is about ${formatUsd(sizeForTen(idea).toFixed(0), true)}. `
              : null}
            {idea.until === null ? null : `Closed anyway on ${formatDateTime(idea.until)}.`}
          </p>
        ) : null}
      </Card>
    </>
  );
}

/** One trade idea: the chart with its plan, what speaks for and against it, and the choice (Agents 14). */
export function TradeIdeaPage({ id }: Readonly<{ id: string }>): JSX.Element {
  const fetcher = useCallback(() => api.tradeIdea(id), [id]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('trade-idea', id));
  usePoll(reload, POLL_MS, true);
  const action = useKeyedAction(reload);
  return (
    <Page
      title="Trade idea"
      {...(data === undefined ? {} : { description: `${data.idea.signal} · ${formatDateTime(data.idea.at)}` })}
      actions={
        <Link href={IDEAS_HREF} className="text-sm text-zinc-400 hover:text-zinc-100">
          ← All ideas
        </Link>
      }
    >
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      {data === undefined ? null : <Idea detail={data} action={action} />}
    </Page>
  );
}
