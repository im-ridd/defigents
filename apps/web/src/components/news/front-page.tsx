'use client';

import type { NewsStoryView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { formatAgo } from '@/lib/format.ts';
import { TOPIC_LABELS, toldBy } from '@/lib/news.ts';
import { cn } from '../ui.tsx';
import { StoryPicture } from './picture.tsx';

/** The room of each story on a computer: the first one large on the left, the others fill the right. */
function room(index: number, count: number): string {
  if (count === 1) return 'lg:col-span-4 lg:row-span-2';
  if (index === 0) return 'lg:col-span-2 lg:row-span-2';
  if (count === 2) return 'lg:col-span-2 lg:row-span-2';
  // Two or three on the right: rows of the whole width, and the last one wide when they are odd.
  if (count === 3 || (count === 4 && index === 3)) return 'lg:col-span-2';
  return '';
}

function Headline({
  story,
  main,
  className,
  onOpen,
}: Readonly<{ story: NewsStoryView; main: boolean; className: string; onOpen: () => void }>): JSX.Element {
  return (
    <li className={cn('w-[84%] shrink-0 snap-center sm:w-[22rem] lg:w-auto', className)}>
      <button
        type="button"
        onClick={onOpen}
        className="group relative block h-60 w-full overflow-hidden rounded-2xl border border-zinc-800 text-left lg:h-full"
      >
        <StoryPicture
          story={story}
          eager
          className="absolute inset-0 size-full object-cover transition duration-300 motion-safe:group-hover:scale-[1.02]"
        />
        <span className="absolute inset-0 bg-linear-to-t from-black/90 via-black/55 to-black/5" />
        <span className="absolute inset-x-0 bottom-0 block space-y-1.5 p-4">
          <span className="block text-xs font-medium tracking-wide text-zinc-300 uppercase">
            {TOPIC_LABELS[story.topic]}
          </span>
          <span
            className={cn(
              'line-clamp-3 font-semibold text-balance text-white',
              main ? 'text-lg leading-snug lg:text-2xl' : 'text-lg leading-snug lg:text-base',
            )}
          >
            {story.title}
          </span>
          {main ? <span className="hidden text-sm text-zinc-200 lg:line-clamp-2">{story.summary}</span> : null}
          <span className="block text-xs text-zinc-300">
            {toldBy(story)} · {formatAgo(story.lastPostedAt)}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * The main stories, as a newspaper opens: on phones a row to swipe, on a computer a large one with
 * the others beside it. It never moves by itself.
 */
export function FrontPage({
  stories,
  onOpen,
}: Readonly<{ stories: readonly NewsStoryView[]; onOpen: (id: string) => void }>): JSX.Element | null {
  if (stories.length === 0) return null;
  return (
    <ul
      aria-label="Top stories"
      className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 lg:grid lg:h-[25rem] lg:grid-cols-4 lg:grid-rows-2 lg:overflow-visible"
    >
      {stories.map((story, index) => (
        <Headline
          key={story.id}
          story={story}
          main={index === 0}
          className={room(index, stories.length)}
          onOpen={() => {
            onOpen(story.id);
          }}
        />
      ))}
    </ul>
  );
}
