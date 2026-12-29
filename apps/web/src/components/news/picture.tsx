'use client';

import type { NewsStoryView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { newsImageUrl } from '@/lib/news.ts';
import { cn } from '../ui.tsx';

/** The picture of a story; without one, its coin in large letters on a plain ground. */
export function StoryPicture({
  story,
  className,
  eager = false,
}: Readonly<{ story: NewsStoryView; className?: string; eager?: boolean }>): JSX.Element {
  const [failed, setFailed] = useState(false);
  if (story.image && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- served by our API behind the session, already small
      <img
        src={newsImageUrl(story.image)}
        alt=""
        loading={eager ? 'eager' : 'lazy'}
        className={cn('bg-zinc-800', className)}
        onError={() => {
          setFailed(true);
        }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        'flex items-start justify-end bg-linear-to-br from-zinc-700 to-zinc-900 px-4 py-3 text-4xl font-bold tracking-tight text-zinc-500',
        className,
      )}
    >
      {story.coins[0]}
    </span>
  );
}
