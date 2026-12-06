'use client';

import type { MoveSource, StoriesQuery, StorySummaryView, StoryView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDay } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import {
  flowWords,
  fractionPercent,
  shareText,
  storyFacts,
  storyLogo,
  storyResult,
  storyTitle,
  storyTone,
  TONE_CLASSES,
  traderHref,
  txLink,
} from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { TokenLogo } from '../token-logo.tsx';
import { Alert, Button, Card, cn } from '../ui.tsx';

export interface StoryFilters {
  readonly tenantId: string;
  readonly followedId: string | undefined;
  readonly source: MoveSource;
  readonly notable: boolean;
}

function query(filters: StoryFilters, before?: string): StoriesQuery {
  return {
    followedId: filters.followedId,
    source: filters.source,
    notable: filters.notable ? 'true' : 'false',
    before,
  };
}

/** Where the followed traders moved their money in the last day, coin by coin. */
function SummaryCard({ summary }: Readonly<{ summary: StorySummaryView }>): JSX.Element {
  const money = useMoney();
  const largest = Math.max(...summary.flows.map((f) => Math.abs(Number(f.netUsd))), 0);
  const counts = [
    `${String(summary.traders)} ${summary.traders === 1 ? 'trader' : 'traders'} moved`,
    `${String(summary.opened)} opened`,
    `${String(summary.closed)} closed`,
  ].join(' · ');
  return (
    <Card title="Last 24 hours" description={counts}>
      {summary.flows.length === 0 ? (
        <p className="text-sm text-zinc-400">No change of exposure on perps.</p>
      ) : (
        <ul className="space-y-3">
          {summary.flows.map((flow) => {
            const words = flowWords(flow);
            const net = money.convert(flow.netUsd);
            const width = largest > 0 ? Math.max((Math.abs(Number(flow.netUsd)) / largest) * 100, 2) : 0;
            return (
              <li key={flow.asset} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3">
                <TokenLogo url={flow.logoUrl} symbol={flow.symbol} />
                <div className="min-w-0">
                  <p className="truncate text-sm text-zinc-100">
                    {flow.symbol ?? '?'} <span className="text-zinc-500">· {words.traders}</span>
                  </p>
                  <div className="mt-1 h-1.5 rounded-full bg-zinc-800" aria-hidden="true">
                    <div
                      className={cn('h-1.5 rounded-full', net < 0 ? 'bg-red-400/70' : 'bg-emerald-400/70')}
                      style={{ width: `${String(width)}%` }}
                    />
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <p className={cn('text-sm', tone(net))}>{signed(net, money, 'compact')}</p>
                  <p className="text-xs text-zinc-500">{words.direction}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-zinc-500">
        Change of exposure on Hyperliquid at the price of each move: more long or less short counts up.
      </p>
    </Card>
  );
}

/** The money facts of a perp story: average price, realized result, how it went since. */
function PerpFacts({ perp }: Readonly<{ perp: NonNullable<StoryView['perp']> }>): JSX.Element {
  const money = useMoney();
  const result = storyResult(perp);
  return (
    <>
      {perp.averagePrice === null ? null : <span>avg {money.format(perp.averagePrice, 'fine')}</span>}
      {result?.label === 'PnL' ? (
        <span className={tone(money.convert(result.usd))}>
          PnL {signed(money.convert(result.usd), money, 'compact')}
        </span>
      ) : null}
      {result?.label === 'fees' ? <span>fees {money.format(result.usd, 'compact')}</span> : null}
      {perp.now ? (
        <span
          className={tone(Number(perp.now.move))}
          title={`Price now ${money.format(perp.now.markPrice, 'fine')}: the move since, for the trader`}
        >
          since {fractionPercent(perp.now.move)}
        </span>
      ) : null}
    </>
  );
}

function StoryRow({ story, showTrader }: Readonly<{ story: StoryView; showTrader: boolean }>): JSX.Element {
  const money = useMoney();
  const title = storyTitle(story);
  const logo = storyLogo(story);
  const facts = storyFacts(story);
  const url = txLink(story.source, story.hash);
  const when =
    story.start === story.end
      ? formatDay(story.end, true)
      : `${formatDay(story.start, true)} – ${formatDay(story.end, true)}`;
  return (
    <li className="py-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3">
        <TokenLogo url={logo.url} symbol={logo.symbol} />
        <div className="min-w-0">
          <p className="font-medium break-words text-zinc-100">
            <span className={TONE_CLASSES[storyTone(story)]}>{title.action}</span> {title.subject}
          </p>
          <p className="text-xs break-words text-zinc-500">
            {showTrader ? (
              <>
                <Link href={traderHref(story.address)} className="text-zinc-300 hover:underline">
                  {story.label}
                </Link>
                {' · '}
              </>
            ) : null}
            <span title={when}>{formatAgo(story.end)}</span> · {story.sourceName}
            {url ? (
              <>
                {' · '}
                <a href={url} target="_blank" rel="noreferrer" className="hover:text-zinc-200 hover:underline">
                  view
                </a>
              </>
            ) : null}
          </p>
        </div>
        <div className="text-right tabular-nums">
          <p className="text-sm text-zinc-100">{money.format(story.valueUsd, 'compact')}</p>
          <p className="text-xs text-zinc-500">{shareText(story.accountShare)}</p>
        </div>
      </div>
      {story.perp ? (
        <p className="mt-1.5 ml-11 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400 tabular-nums">
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
          <PerpFacts perp={story.perp} />
        </p>
      ) : null}
    </li>
  );
}

/**
 * The feed told as stories (ADR 0033): a trader's orders on one market become one story, weighed on
 * their own account. Pages of three days, newest first; the summary of the last day on top.
 */
export function StoryFeed({
  filters,
  empty,
  onShowAll,
}: Readonly<{ filters: StoryFilters; empty: JSX.Element; onShowAll: () => void }>): JSX.Element {
  const { tenantId, followedId, source, notable } = filters;
  const loadFirst = useCallback(
    () => api.stories(tenantId, query({ tenantId, followedId, source, notable })),
    [tenantId, followedId, source, notable],
  );
  const first = useApiData(loadFirst, cacheKey('smart-stories', tenantId, followedId, source, String(notable)));
  const [older, setOlder] = useState<{ stories: StoryView[]; next: string | null; from: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (first.error !== undefined) return <Alert tone="error">{errorMessage(first.error)}</Alert>;
  if (!first.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const stories = [...first.data.stories, ...(older?.stories ?? [])];
  const next = older ? older.next : first.data.nextBefore;
  const from = older?.from ?? first.data.from;
  const summary = followedId === undefined && first.data.summary?.traders ? first.data.summary : null;
  if (stories.length === 0 && next === null && !notable) return empty;

  const loadOlder = (): void => {
    if (!next) return;
    setBusy(true);
    setError(null);
    api
      .stories(tenantId, query(filters, next))
      .then((page) => {
        setOlder({ stories: [...(older?.stories ?? []), ...page.stories], next: page.nextBefore, from: page.from });
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      {summary ? <SummaryCard summary={summary} /> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Card>
        {stories.length === 0 ? (
          <div className="space-y-3 text-sm text-zinc-400">
            <p>Nothing that weighs on these traders&apos; accounts since {formatDay(from)}.</p>
            <Button variant="secondary" onClick={onShowAll}>
              Show every move
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {stories.map((story) => (
              <StoryRow key={story.id} story={story} showTrader={followedId === undefined} />
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
          {next ? (
            <Button variant="secondary" busy={busy} onClick={loadOlder}>
              Load older
            </Button>
          ) : null}
          <span>
            {notable ? 'Moves that weigh on the trader, ' : 'Every move, '}since {formatDay(from)}
          </span>
        </div>
      </Card>
    </>
  );
}
