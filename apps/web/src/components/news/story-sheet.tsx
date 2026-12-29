'use client';

import type { NewsStoryView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { formatAgo } from '@/lib/format.ts';
import { TOPIC_LABELS } from '@/lib/news.ts';
import { Sheet, SheetSection } from '../sheet.tsx';
import { Badge } from '../ui.tsx';
import { StoryPicture } from './picture.tsx';

function StoryBody({ story, held }: Readonly<{ story: NewsStoryView; held: ReadonlySet<string> }>): JSX.Element {
  return (
    <>
      {story.image ? (
        <StoryPicture story={story} eager className="max-h-[40dvh] w-full rounded-xl object-contain" />
      ) : null}
      <div className="space-y-2">
        <h3 className="text-xl font-semibold text-balance text-ink">{story.title}</h3>
        <p className="text-sm leading-relaxed text-sub">{story.summary}</p>
      </div>
      {story.coins.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {story.coins.map((coin) => (
            <li key={coin}>
              <Badge>{held.has(coin) ? `${coin} · you hold it` : coin}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <SheetSection title="Read it on Telegram">
        <ul className="divide-y divide-line">
          {story.sources.map((source) => (
            <li key={source.url}>
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-3 py-2.5 text-sm text-ink hover:underline"
              >
                <span className="min-w-0 truncate">{source.title}</span>
                <span className="shrink-0 text-xs text-sub">{formatAgo(source.postedAt)} ↗</span>
              </a>
            </li>
          ))}
        </ul>
      </SheetSection>
      <p className="text-xs text-mute">
        Title and summary are written by AI from the posts, and can be wrong: the channel&apos;s post is the source.
      </p>
    </>
  );
}

/** A story in full: the picture, the summary, the coins and every post that told it. */
export function StorySheet({
  story,
  held,
  onClose,
}: Readonly<{ story: NewsStoryView | undefined; held: ReadonlySet<string>; onClose: () => void }>): JSX.Element {
  return (
    <Sheet open={story !== undefined} onClose={onClose} title={story ? TOPIC_LABELS[story.topic] : ''}>
      {story ? <StoryBody story={story} held={held} /> : null}
    </Sheet>
  );
}
