'use client';

import type { NewsStoryView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { formatAgo } from '@/lib/format.ts';
import { byDay, TOPIC_LABELS, toldBy } from '@/lib/news.ts';
import { ShowMore } from '../ui.tsx';
import { StoryPicture } from './picture.tsx';

const FIRST_STORIES = 15;

function StoryRow({ story, onOpen }: Readonly<{ story: NewsStoryView; onOpen: () => void }>): JSX.Element {
  return (
    <li>
      <button type="button" onClick={onOpen} className="group flex w-full items-start gap-4 py-4 text-left">
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block font-medium text-balance text-zinc-100 group-hover:underline">{story.title}</span>
          <span className="line-clamp-2 text-sm text-zinc-400">{story.summary}</span>
          <span className="block text-xs text-zinc-500">
            {[TOPIC_LABELS[story.topic], toldBy(story), formatAgo(story.lastPostedAt)].join(' · ')}
          </span>
        </span>
        {story.image ? (
          <StoryPicture story={story} className="h-20 w-24 shrink-0 rounded-xl object-cover sm:w-36" />
        ) : null}
      </button>
    </li>
  );
}

/** The other stories, newest first, under the name of their day. */
export function StoryList({
  stories,
  now,
  onOpen,
}: Readonly<{ stories: readonly NewsStoryView[]; now: Date; onOpen: (id: string) => void }>): JSX.Element {
  const [all, setAll] = useState(false);
  return (
    <div className="space-y-6">
      {byDay(all ? stories : stories.slice(0, FIRST_STORIES), now).map(({ day, stories: told }) => (
        <section key={day}>
          <h2 className="border-b border-zinc-800 pb-2 text-base font-semibold text-zinc-100">{day}</h2>
          <ul className="divide-y divide-zinc-800">
            {told.map((story) => (
              <StoryRow
                key={story.id}
                story={story}
                onOpen={() => {
                  onOpen(story.id);
                }}
              />
            ))}
          </ul>
        </section>
      ))}
      <ShowMore
        hidden={stories.length - FIRST_STORIES}
        open={all}
        what="stories"
        onToggle={() => {
          setAll((shown) => !shown);
        }}
      />
    </div>
  );
}
