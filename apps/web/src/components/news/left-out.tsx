'use client';

import type { NewsLeftOutView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { formatAgo } from '@/lib/format.ts';
import { LEFT_OUT_LABELS } from '@/lib/news.ts';
import { Badge, Fold, Folds } from '../ui.tsx';

/** The posts of the last day that are not in the news, each with the reason: a mistake can be seen. */
export function LeftOut({ posts }: Readonly<{ posts: readonly NewsLeftOutView[] }>): JSX.Element | null {
  if (posts.length === 0) return null;
  return (
    <Folds>
      <Fold
        bare
        title="Left out"
        count={posts.length}
        hint="Posts of the last 24 hours that are not in the news, and why"
      >
        <ul className="divide-y divide-line">
          {posts.map(({ source, text, reason }) => (
            <li key={source.url}>
              <a href={source.url} target="_blank" rel="noopener noreferrer" className="group block space-y-1.5 py-3">
                <span className="flex flex-wrap items-center gap-2 text-xs text-mute">
                  <Badge>{LEFT_OUT_LABELS[reason]}</Badge>
                  {source.title} · {formatAgo(source.postedAt)}
                </span>
                {text === '' ? null : (
                  <span className="line-clamp-2 text-sm break-words text-sub group-hover:underline">{text}</span>
                )}
              </a>
            </li>
          ))}
        </ul>
      </Fold>
    </Folds>
  );
}
