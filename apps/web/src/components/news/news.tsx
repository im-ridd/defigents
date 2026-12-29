'use client';

import type { NewsResponse } from '@defigents/api-contract';
import { use, useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { heldTickers, NEWS_FILTERS, newsPage, type NewsFilter } from '@/lib/news.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { SectionShown } from '../section-shown.ts';
import { InfoButton } from '../sheet.tsx';
import { Alert, Toggle } from '../ui.tsx';
import { FrontPage } from './front-page.tsx';
import { LeftOut } from './left-out.tsx';
import { StoryList } from './story-list.tsx';
import { StorySheet } from './story-sheet.tsx';

/** The channels are read every 15 minutes: the page asks again a little more often while it is in view. */
const REFRESH_MS = 5 * 60_000;

function AboutNews({ channels }: Readonly<{ channels: readonly string[] }>): JSX.Element {
  return (
    <InfoButton title="News">
      <p>
        Every 15 minutes the app reads these public Telegram channels: {channels.join(', ')}. AI leaves out ads,
        opinions and price analyses, writes a short title and summary, and joins the posts that tell the same fact.
      </p>
      <p>Facts from outside crypto are kept only when they are very important for the whole world.</p>
      <p>What was left out, and why, is at the bottom of the page.</p>
    </InfoButton>
  );
}

const EMPTY: Readonly<Record<'all' | 'mine' | 'topic', string>> = {
  all: 'No news in the last three days.',
  mine: 'No news about your coins in the last three days.',
  topic: 'No news on this topic in the last three days.',
};

function emptyText(filter: NewsFilter): string {
  return EMPTY[filter === 'all' || filter === 'mine' ? filter : 'topic'];
}

function NewsPage({ news, held }: Readonly<{ news: NewsResponse; held: ReadonlySet<string> }>): JSX.Element {
  const [filter, setFilter] = useState<NewsFilter>('all');
  const [openId, setOpenId] = useState<string>();
  const { front, rest } = useMemo(() => newsPage(news, filter, held), [news, filter, held]);
  const close = useCallback(() => {
    setOpenId(undefined);
  }, []);
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Toggle
          label="Topic"
          options={NEWS_FILTERS}
          value={filter}
          onChange={setFilter}
          className="min-w-0 overflow-x-auto [scrollbar-width:none]"
        />
        <AboutNews channels={news.channels} />
      </div>
      <FrontPage stories={front} onOpen={setOpenId} />
      {front.length + rest.length === 0 ? <p className="py-6 text-sm text-zinc-400">{emptyText(filter)}</p> : null}
      <StoryList key={filter} stories={rest} now={new Date()} onOpen={setOpenId} />
      {filter === 'all' ? <LeftOut posts={news.leftOut} /> : null}
      {news.waiting > 0 ? (
        <p className="text-xs text-zinc-500">
          {news.waiting === 1 ? '1 post is' : `${String(news.waiting)} posts are`} still to be read.
        </p>
      ) : null}
      <StorySheet story={news.stories.find((story) => story.id === openId)} held={held} onClose={close} />
    </div>
  );
}

/** The news of the channels (ADR 0066): the main stories, then the others by day. For the operator only, for now. */
export function News({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const news = useApiData(api.news, cacheKey('news'));
  const loadCoins = useCallback(() => api.portfolio(tenantId, { includeHidden: 'false' }), [tenantId]);
  const { data: portfolio } = useApiData(loadCoins, cacheKey('portfolio', tenantId, undefined, false));
  const held = useMemo(() => heldTickers(portfolio), [portfolio]);
  const shown = use(SectionShown);
  const { reload } = news;
  useEffect(() => {
    if (!shown) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, REFRESH_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [shown, reload]);
  return (
    <div className="space-y-5">
      {news.error === undefined ? null : <Alert tone="error">{errorMessage(news.error)}</Alert>}
      {news.data ? <NewsPage news={news.data} held={held} /> : null}
      {news.data === undefined && news.error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </div>
  );
}
