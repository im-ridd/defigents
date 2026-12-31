'use client';

import type { NewsResponse, NewsStoryView } from '@defigents/api-contract';
import { use, useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { heldTickers, newsPage } from '@/lib/news.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { Today } from '../market/today.tsx';
import { SectionShown } from '../section-shown.ts';
import { FrontPage } from './front-page.tsx';
import { LeftOut } from './left-out.tsx';
import { StoryList } from './story-list.tsx';
import { StorySheet } from './story-sheet.tsx';

/** The channels are read every 15 minutes: the page asks again a little more often while it is in view. */
const REFRESH_MS = 5 * 60_000;

/** Every story but the main ones, by day, and what was left out. */
function Latest({
  news,
  stories,
  onOpen,
}: Readonly<{ news: NewsResponse; stories: readonly NewsStoryView[]; onOpen: (id: string) => void }>): JSX.Element {
  return (
    <div className="space-y-5">
      {stories.length === 0 ? <p className="py-6 text-sm text-sub">No other news in the last three days.</p> : null}
      <StoryList stories={stories} now={new Date()} onOpen={onOpen} />
      <LeftOut posts={news.leftOut} />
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
  const [openId, setOpenId] = useState<string>();
  const close = useCallback(() => {
    setOpenId(undefined);
  }, []);
  const { data } = news;
  const page = useMemo(() => (data ? newsPage(data) : undefined), [data]);
  return (
    <>
      <Today
        tenantId={tenantId}
        requests={[news]}
        front={page ? <FrontPage stories={page.front} onOpen={setOpenId} /> : null}
        latest={data && page ? <Latest news={data} stories={page.rest} onOpen={setOpenId} /> : undefined}
      />
      <StorySheet story={data?.stories.find((story) => story.id === openId)} held={held} onClose={close} />
    </>
  );
}
