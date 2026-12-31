'use client';

import type { NewsStoryView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { formatAgo } from '@/lib/format.ts';
import { TOPIC_LABELS, toldBy } from '@/lib/news.ts';
import { cn } from '../ui.tsx';
import { StoryPicture } from './picture.tsx';

/**
 * The room of each story on a computer: the first one large on the left, the others one under the
 * other beside it; on a wide column two by two.
 */
function room(index: number, count: number): string {
  if (index === 0) return count === 1 ? '@lg:col-span-full @lg:row-span-full' : '@lg:row-span-full @5xl:col-span-2';
  // Alone in its row, on a wide column: two or three rows of one story, the last of an odd number.
  const wide = count <= 3 || (count === 4 && index === 3);
  return cn('@lg:col-start-2 @5xl:col-start-auto', wide && '@5xl:col-span-2', count === 2 && '@5xl:row-span-2');
}

/** Beside the large story, one row for each of the others. */
const ROWS: Readonly<Record<number, string>> = {
  1: '@lg:grid-rows-1',
  2: '@lg:grid-rows-1',
  3: '@lg:grid-rows-2',
  4: '@lg:grid-rows-3',
};
const MOST_ROWS = '@lg:grid-rows-4';

function Headline({
  story,
  main,
  className,
  onOpen,
}: Readonly<{ story: NewsStoryView; main: boolean; className: string; onOpen: () => void }>): JSX.Element {
  return (
    <li className={cn('w-[84%] shrink-0 snap-center sm:w-[22rem] @lg:min-h-0 @lg:w-auto', className)}>
      <button
        type="button"
        onClick={onOpen}
        className="group relative block h-60 w-full overflow-hidden rounded-2xl border border-line text-left @lg:h-full"
      >
        <StoryPicture
          story={story}
          eager
          className={cn(
            'absolute inset-0 size-full object-cover transition duration-300 motion-safe:group-hover:scale-[1.02]',
            // The letters that stand for a picture have no room beside the title.
            !main && '@lg:@max-5xl:*:hidden',
          )}
        />
        <span className="absolute inset-0 bg-linear-to-t from-black/90 via-black/55 to-black/5" />
        <span className={cn('absolute inset-x-0 bottom-0 block space-y-1.5 p-4', !main && '@lg:space-y-1 @lg:p-3')}>
          <span
            className={cn('block text-xs font-medium tracking-wide text-sub uppercase', !main && '@lg:@max-5xl:hidden')}
          >
            {TOPIC_LABELS[story.topic]}
          </span>
          <span
            className={cn(
              'line-clamp-3 text-lg leading-snug font-semibold text-balance text-white',
              main ? '@lg:text-xl @5xl:text-2xl' : '@lg:line-clamp-2 @lg:text-sm @5xl:line-clamp-3 @5xl:text-base',
            )}
          >
            {story.title}
          </span>
          {main ? <span className="hidden text-sm text-ink @lg:line-clamp-2">{story.summary}</span> : null}
          <span className="block text-xs text-sub">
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
    <div className="@container">
      <ul
        aria-label="Top stories"
        className={cn(
          '-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 [scrollbar-width:none] nav:mx-0 nav:px-0',
          '@lg:grid @lg:h-[25rem] @lg:grid-cols-2 @2xl:grid-cols-[3fr_2fr] @lg:overflow-visible',
          ROWS[stories.length] ?? MOST_ROWS,
          '@5xl:grid-cols-4 @5xl:grid-rows-2',
        )}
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
    </div>
  );
}
