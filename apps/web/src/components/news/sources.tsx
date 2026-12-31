'use client';

import type { NewsChannelPreview, NewsSourcesResponse, NewsSourceView } from '@defigents/api-contract';
import { useState, type JSX, type SyntheticEvent } from 'react';
import { api } from '@/lib/api.ts';
import { formatAgo } from '@/lib/format.ts';
import { channelNameOf, sourceLine } from '@/lib/news.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { RefreshError } from '../refresh-error.tsx';
import { Sheet, SheetSection } from '../sheet.tsx';
import { Switch } from '../switch.tsx';
import { Alert, Button, Empty, Field } from '../ui.tsx';

/** What a channel writes, to decide on: its latest posts, then "Add". */
function Preview({
  seen,
  busy,
  onAdd,
  onCancel,
}: Readonly<{ seen: NewsChannelPreview; busy: boolean; onAdd: () => void; onCancel: () => void }>): JSX.Element {
  return (
    <div className="space-y-3 rounded-xl bg-panel p-4">
      <p className="min-w-0 text-sm break-words">
        <span className="font-medium text-ink">{seen.title}</span> <span className="text-mute">@{seen.channel}</span>
      </p>
      <ul className="divide-y divide-line">
        {seen.posts.map((post) => (
          <li key={post.url} className="space-y-1 py-2.5">
            <p className="line-clamp-3 text-sm break-words text-sub">
              {post.text === '' ? 'Only a picture or a video' : post.text}
            </p>
            <p className="text-xs text-mute">{formatAgo(post.postedAt)}</p>
          </li>
        ))}
      </ul>
      {seen.posts.length === 0 ? <Empty>No posts yet.</Empty> : null}
      <div className="flex items-center gap-3">
        {seen.added ? (
          <span className="text-sm text-sub">Already in your list</span>
        ) : (
          <Button busy={busy} onClick={onAdd}>
            Add channel
          </Button>
        )}
        <Button variant="secondary" onClick={onCancel}>
          {seen.added ? 'Close' : 'Cancel'}
        </Button>
      </div>
    </div>
  );
}

/** A channel by its name or its link: first what it writes, then it can be added. */
function AddChannel({
  onChanged,
}: Readonly<{ onChanged: (change: Promise<NewsSourcesResponse>) => Promise<void> }>): JSX.Element {
  const [text, setText] = useState('');
  const [seen, setSeen] = useState<NewsChannelPreview>();
  const { busy, error, run } = useCall();
  const channel = channelNameOf(text);
  const look = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (channel === undefined) return;
    run(async () => {
      setSeen(await api.previewNewsChannel(channel));
    });
  };
  const clear = (): void => {
    setSeen(undefined);
    setText('');
  };
  return (
    <div className="space-y-3">
      <form onSubmit={look} className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <Field
            label="Add a public Telegram channel"
            placeholder="@name or t.me/name"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setSeen(undefined);
            }}
          />
        </div>
        <Button type="submit" variant="secondary" busy={busy && !seen} disabled={channel === undefined}>
          Preview
        </Button>
      </form>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {seen ? (
        <Preview
          seen={seen}
          busy={busy}
          onCancel={clear}
          onAdd={() => {
            run(async () => {
              await onChanged(api.addNewsSource(seen.channel));
              clear();
            });
          }}
        />
      ) : null}
    </div>
  );
}

function SourceRow({
  source,
  busy,
  onTurn,
  onRemove,
}: Readonly<{
  source: NewsSourceView;
  busy: boolean;
  onTurn: (enabled: boolean) => void;
  onRemove: () => void;
}>): JSX.Element {
  return (
    <li className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <Switch
          label={source.title}
          hint={sourceLine(source)}
          checked={source.enabled}
          disabled={busy}
          onChange={onTurn}
        />
      </div>
      <button
        type="button"
        aria-label={`Remove ${source.title}`}
        disabled={busy}
        onClick={onRemove}
        className="grid size-8 shrink-0 place-items-center rounded-full text-mute hover:bg-strong hover:text-ink disabled:opacity-50"
      >
        <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
    </li>
  );
}

function SourcesPanel({ onNews }: Readonly<{ onNews: () => Promise<void> }>): JSX.Element {
  const { data, error, reload } = useApiData(api.newsSources, cacheKey('news-sources'));
  const { busy, error: failure, run } = useCall();
  /** The list as it is after a change, then the news without or with that channel. */
  const changed = async (change: Promise<NewsSourcesResponse>): Promise<void> => {
    await change;
    await Promise.all([reload(), onNews()]);
  };
  return (
    <>
      <AddChannel onChanged={changed} />
      <SheetSection title="Channels, last 7 days">
        <RefreshError requests={[{ data, error }]} />
        {failure ? <Alert tone="error">{failure}</Alert> : null}
        {data === undefined && error === undefined ? <Empty>Loading…</Empty> : null}
        {data?.sources.length === 0 ? <Empty>No channel yet.</Empty> : null}
        <ul className="divide-y divide-line">
          {data?.sources.map((source) => (
            <SourceRow
              key={source.channel}
              source={source}
              busy={busy}
              onTurn={(enabled) => {
                run(() => changed(api.turnNewsSource(source.channel, enabled)));
              }}
              onRemove={() => {
                if (!window.confirm(`Remove ${source.title}? Its posts leave the news.`)) return;
                run(() => changed(api.removeNewsSource(source.channel)));
              }}
            />
          ))}
        </ul>
      </SheetSection>
    </>
  );
}

/** The channels the news come from, behind a button: which are read, one more, one less (ADR 0066). */
export function NewsSources({ onNews }: Readonly<{ onNews: () => Promise<void> }>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className="shrink-0 text-sm font-medium text-accent hover:text-ink"
      >
        Sources
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Sources"
      >
        <SourcesPanel onNews={onNews} />
      </Sheet>
    </>
  );
}
