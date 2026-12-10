'use client';

import type { AirdropProposalGroupSummary, AirdropProposalsResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { Alert, Badge, Button, Card, Field, Page } from '@/components/ui.tsx';
import { POST_KIND_LABELS, reviewHref, STATUS_LABELS, STATUS_TONE } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** The dates a group spans: one day, or the first and the last. */
function spanOf(group: AirdropProposalGroupSummary): string {
  const first = formatDate(group.firstPostedAt);
  const last = formatDate(group.lastPostedAt);
  return first === last ? last : `${first} – ${last}`;
}

/** How many posts a group gathers, or what its only post is. */
function postsOf(group: AirdropProposalGroupSummary): string {
  if (group.posts > 1) return `${String(group.posts)} posts`;
  return group.kind ? POST_KIND_LABELS[group.kind] : '';
}

function GroupRow({ group }: Readonly<{ group: AirdropProposalGroupSummary }>): JSX.Element {
  return (
    <li>
      <Link href={reviewHref(group.id)} className="flex items-start justify-between gap-3 py-3">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate font-medium text-zinc-100">{group.name}</span>
            {group.projectName === null ? <Badge tone="good">New card</Badge> : <Badge tone="warn">Update</Badge>}
            {group.status ? <Badge tone={STATUS_TONE[group.status]}>{STATUS_LABELS[group.status]}</Badge> : null}
          </span>
          {group.summary ? <span className="mt-1 block text-xs text-zinc-400">{group.summary}</span> : null}
          {group.similarTo === null ? null : (
            <span className="mt-1 block text-xs text-amber-300">Maybe the same as {group.similarTo}</span>
          )}
        </span>
        <span className="shrink-0 text-right text-xs text-zinc-500">
          <span className="block">{spanOf(group)}</span>
          <span className="block">
            {postsOf(group)}
            {group.pasted ? ' · pasted' : ''}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** What the model has yet to read, and what it could not. */
function Backlog({ data }: Readonly<{ data: AirdropProposalsResponse }>): JSX.Element | null {
  const parts = [
    data.pendingPosts > 0 ? `${String(data.pendingPosts)} posts waiting to be read` : '',
    data.failedPosts > 0 ? `${String(data.failedPosts)} the model could not read` : '',
  ].filter((part) => part !== '');
  if (parts.length === 0) return null;
  return <p className="text-sm text-zinc-400">{parts.join(' · ')}.</p>;
}

/** An airdrop found elsewhere: pasted here, read by the same model, proposed like the channel's posts. */
function AddFromText({ onSaved }: Readonly<{ onSaved: () => Promise<void> }>): JSX.Element {
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const submit = (): void => {
    setBusy(true);
    setMessage(null);
    api
      .addAirdropPost({ text: text.trim(), url: url.trim() === '' ? null : url.trim() })
      .then(async () => {
        setText('');
        setUrl('');
        setMessage({ tone: 'success', text: 'Saved: the model reads it within a minute or two.' });
        await onSaved();
      })
      .catch((failure: unknown) => {
        setMessage({ tone: 'error', text: errorMessage(failure) });
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Card
      title="Add from text"
      description="Paste a post or an announcement found elsewhere: it is read like the channel's."
    >
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="block text-sm">
          <span className="font-medium text-zinc-200">Text</span>
          <textarea
            rows={5}
            maxLength={8000}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
            className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 focus:border-emerald-400 focus:outline-none"
          />
        </label>
        <Field
          label="Link (optional)"
          type="url"
          placeholder="https://…"
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
          }}
        />
        {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
        <Button type="submit" variant="secondary" busy={busy} disabled={text.trim() === ''}>
          Add
        </Button>
      </form>
    </Card>
  );
}

function Inbox(): JSX.Element {
  const { data, error, reload } = useApiData(api.airdropProposals, cacheKey('airdrop-proposals'));
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  return (
    <Page
      title="Inbox"
      description="What the model read in the channel's posts, the posts about one project together. Open one to approve it, corrected if needed, or dismiss it."
      actions={
        <Link href="/airdrops" className="text-sm text-zinc-400 hover:text-zinc-200">
          Back to airdrops
        </Link>
      }
    >
      <Backlog data={data} />
      <Card title="Proposals">
        {data.groups.length === 0 ? (
          <p className="text-sm text-zinc-500">Nothing to review.</p>
        ) : (
          <ul className="divide-y divide-zinc-800 text-sm">
            {data.groups.map((group) => (
              <GroupRow key={group.id} group={group} />
            ))}
          </ul>
        )}
      </Card>
      <AddFromText onSaved={reload} />
    </Page>
  );
}

/** The curator's inbox (Fase 2 A2): proposals from the channel by project, newest activity first. */
export default function AirdropInboxPage(): JSX.Element {
  return (
    <CuratorOnly>
      <Inbox />
    </CuratorOnly>
  );
}
