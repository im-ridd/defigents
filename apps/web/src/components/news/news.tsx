'use client';

import type { NewsResponse, NewsStoryView } from '@defigents/api-contract';
import { use, useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { heldTickers, NEWS_FILTERS, newsPage, type NewsFilter } from '@/lib/news.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { Today } from '../market/today.tsx';
import { SectionShown } from '../section-shown.ts';
import { InfoButton } from '../sheet.tsx';
import { Toggle } from '../ui.tsx';
import { FrontPage } from './front-page.tsx';
import { LeftOut } from './left-out.tsx';
import { NewsSources } from './sources.tsx';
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

/** Every story but the main ones, by day and by topic, and what was left out. */
function Latest({
  news,
  filter,
  onFilter,
  stories,
  onOpen,
  onSources,
}: Readonly<{
  news: NewsResponse;
  filter: NewsFilter;
  onFilter: (filter: NewsFilter) => void;
  stories: readonly NewsStoryView[];
  onOpen: (id: string) => void;
  /** The channels changed. */
  onSources: () => Promise<void>;
}>): JSX.Element {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Toggle
          label="Topic"
          options={NEWS_FILTERS}
          value={filter}
          onChange={onFilter}
          className="min-w-0 overflow-x-auto [scrollbar-width:none]"
        />
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <NewsSources onNews={onSources} />
          <AboutNews channels={news.channels} />
        </div>
      </div>
      {stories.length === 0 ? <p className="py-6 text-sm text-sub">{emptyText(filter)}</p> : null}
      <StoryList key={filter} stories={stories} now={new Date()} onOpen={onOpen} />
      {filter === 'all' ? <LeftOut posts={news.leftOut} /> : null}
      {news.waiting > 0 ? (
        <p className="text-xs text-mute">
          {news.waiting === 1 ? '1 post is' : `${String(news.waiting)} posts are`} still to be read.
        </p>
      ) : null}
    </div>
  );
}

/** Asks for the news again every few minutes, while the tab is the one in view. */
function useFreshNews(): ApiData<NewsResponse> {
  const news = useApiData(api.news, cacheKey('news'));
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
  return news;
}

/**
 * News, the first tab of Market (ADR 0066): the market's mood, the main stories, then the others by
 * day. For the operator only, for now.
 */
export function News({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const news = useFreshNews();
  const loadCoins = useCallback(() => api.portfolio(tenantId, { includeHidden: 'false' }), [tenantId]);
  const { data: portfolio } = useApiData(loadCoins, cacheKey('portfolio', tenantId, undefined, false));
  const held = useMemo(() => heldTickers(portfolio), [portfolio]);
  const [filter, setFilter] = useState<NewsFilter>('all');
  const [openId, setOpenId] = useState<string>();
  const close = useCallback(() => {
    setOpenId(undefined);
  }, []);
  const { data } = news;
  const page = useMemo(() => (data ? newsPage(data, filter, held) : undefined), [data, filter, held]);
  return (
    <>
      <Today
        tenantId={tenantId}
        requests={[news]}
        front={page ? <FrontPage stories={page.front} onOpen={setOpenId} /> : null}
        latest={
          data && page ? (
            <Latest
              news={data}
              filter={filter}
              onFilter={setFilter}
              stories={page.rest}
              onOpen={setOpenId}
              onSources={news.reload}
            />
          ) : undefined
        }
      />
      <StorySheet story={data?.stories.find((story) => story.id === openId)} held={held} onClose={close} />
    </>
  );
}
