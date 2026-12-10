'use client';

import type {
  AirdropCandidateResponse,
  AirdropMergeTarget,
  AirdropProposalView,
  CandidateState,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { Alert, Badge, Button, Card, Page, Toggle } from '@/components/ui.tsx';
import { ageLabel, CATEGORY_LABELS, POST_KIND_LABELS, STATUS_LABELS, STATUS_TONE } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { CANDIDATE_DECISIONS, CANDIDATE_STATE_LABELS, CANDIDATE_STATE_TONE, namedLongAgo } from '@/lib/radar.ts';
import { cacheKey, clearApiCache, useApiData } from '@/lib/use-api-data.ts';

const RADAR = '/airdrops/radar';

type Decision = Exclude<CandidateState, 'card'>;

/** Runs a change, showing its failure; true when it worked. */
function useAction(): {
  busy: boolean;
  failure: string | null;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
} {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      clearApiCache();
      return true;
    } catch (error) {
      setFailure(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, failure, run };
}

function Header({ candidate, now }: Readonly<{ candidate: AirdropCandidateResponse; now: Date }>): JSX.Element {
  const named = `First named ${formatDate(candidate.firstPostedAt)} (${ageLabel(candidate.firstPostedAt, now)} ago)`;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={CANDIDATE_STATE_TONE[candidate.state]}>{CANDIDATE_STATE_LABELS[candidate.state]}</Badge>
        {candidate.status ? (
          <Badge tone={STATUS_TONE[candidate.status]}>{STATUS_LABELS[candidate.status]}</Badge>
        ) : null}
        {candidate.category ? <Badge>{CATEGORY_LABELS[candidate.category]}</Badge> : null}
        {namedLongAgo(candidate, now) ? <Badge tone="bad">Likely farmed by many already</Badge> : null}
      </div>
      <p className="text-sm text-zinc-400">
        {named} · last {formatDate(candidate.lastPostedAt)} · {candidate.posts}{' '}
        {candidate.posts === 1 ? 'post' : 'posts'}
      </p>
      {candidate.similarTo === null ? null : (
        <p className="text-sm text-amber-300">Maybe the same as {candidate.similarTo}: merge it below if so.</p>
      )}
      {candidate.projectId === null ? null : (
        <Link href={`/airdrops/project?id=${candidate.projectId}`} className="text-sm text-emerald-300 underline">
          Open the card written from it
        </Link>
      )}
    </div>
  );
}

/** The operator's decision and note. */
function Decision({
  candidate,
  onSaved,
}: Readonly<{ candidate: AirdropCandidateResponse; onSaved: () => Promise<void> }>): JSX.Element {
  const [note, setNote] = useState(candidate.note);
  const { busy, failure, run } = useAction();
  const save = (body: { state?: Decision; note?: string }): void => {
    void run(() => api.updateAirdropCandidate(candidate.id, body)).then((done) => (done ? onSaved() : undefined));
  };
  return (
    <Card title="Decision" description="To analyze: we research it and write the card together.">
      <div className="space-y-4">
        {candidate.state === 'card' ? (
          <p className="text-sm text-zinc-400">A card was written from it.</p>
        ) : (
          <Toggle
            label="Decision"
            options={CANDIDATE_DECISIONS.map((state) => ({ value: state, label: CANDIDATE_STATE_LABELS[state] }))}
            value={candidate.state}
            onChange={(state) => {
              if (!busy) save({ state });
            }}
            className="w-fit flex-wrap"
          />
        )}
        <label className="block text-sm">
          <span className="font-medium text-zinc-200">Note</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 focus:border-emerald-400 focus:outline-none"
          />
        </label>
        <Button
          variant="secondary"
          busy={busy}
          disabled={note.trim() === candidate.note}
          onClick={() => {
            save({ note: note.trim() });
          }}
        >
          Save note
        </Button>
        {failure ? <Alert tone="error">{failure}</Alert> : null}
      </div>
    </Card>
  );
}

/** What the posts say about it: the tasks of the newest post that names some, and every link. */
function WhatTheChannelSays({ candidate }: Readonly<{ candidate: AirdropCandidateResponse }>): JSX.Element | null {
  const tasks = candidate.signals.find((signal) => signal.project.tasks.length > 0)?.project.tasks ?? [];
  const links = [...new Set(candidate.signals.flatMap((signal) => signal.project.links))];
  if (candidate.why === null && tasks.length === 0 && links.length === 0) return null;
  return (
    <Card title="What the channel says" description="Read by the model from the posts: check it in the posts below.">
      <div className="space-y-3 text-sm">
        {candidate.why ? <p className="text-zinc-300">{candidate.why}</p> : null}
        {tasks.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-zinc-300">
            {tasks.map((task) => (
              <li key={task}>{task}</li>
            ))}
          </ul>
        ) : null}
        {links.length > 0 ? (
          <ul className="space-y-1">
            {links.map((link) => (
              <li key={link} className="truncate">
                <a href={link} target="_blank" rel="noreferrer noopener" className="text-emerald-300 hover:underline">
                  {link}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}

function PostItem({ signal }: Readonly<{ signal: AirdropProposalView }>): JSX.Element {
  const facts = [
    formatDate(signal.postedAt),
    signal.kind ? POST_KIND_LABELS[signal.kind] : '',
    signal.source === 'manual' ? 'pasted' : '',
  ].filter((part) => part !== '');
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3 text-xs text-zinc-500">
        <span>{facts.join(' · ')}</span>
        {signal.postUrl ? (
          <a
            href={signal.postUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="text-emerald-300 hover:underline"
          >
            Open
          </a>
        ) : null}
      </div>
      {signal.summary ? <p className="text-sm text-zinc-300">{signal.summary}</p> : null}
      <details>
        <summary className="cursor-pointer text-xs text-zinc-400">Post text</summary>
        <p className="mt-2 max-h-72 overflow-y-auto rounded-lg bg-zinc-950 p-3 text-sm break-words whitespace-pre-wrap text-zinc-400">
          {signal.postText}
        </p>
      </details>
    </li>
  );
}

const targetLabel = (target: AirdropMergeTarget): string =>
  `${target.name} (${target.kind === 'card' ? 'card' : 'candidate'})`;

/** The candidate is the same project as another candidate or a card: its posts go there. */
function Merge({ candidate }: Readonly<{ candidate: AirdropCandidateResponse }>): JSX.Element | null {
  const router = useRouter();
  const [chosen, setChosen] = useState('');
  const { busy, failure, run } = useAction();
  if (candidate.state === 'card' || candidate.targets.length === 0) return null;
  const target = candidate.targets.find((t) => `${t.kind}:${t.id}` === chosen);
  const merge = (): void => {
    if (!target) return;
    const what = target.kind === 'card' ? 'news to review on the card' : 'posts of the other candidate';
    if (!window.confirm(`Merge ${candidate.name} into ${target.name}? Its posts become ${what}.`)) return;
    void run(() => api.mergeAirdropCandidate(candidate.id, { into: target.kind, id: target.id })).then((done) => {
      if (done) router.push(RADAR);
    });
  };
  return (
    <Card title="Same project as…" description="A duplicate, or news about a card we have: merge it there.">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Merge into"
          value={chosen}
          onChange={(event) => {
            setChosen(event.target.value);
          }}
          className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
        >
          <option value="">Choose…</option>
          {candidate.targets.map((t) => (
            <option key={`${t.kind}:${t.id}`} value={`${t.kind}:${t.id}`}>
              {t.similar ? `★ ${targetLabel(t)}` : targetLabel(t)}
            </option>
          ))}
        </select>
        <Button variant="secondary" busy={busy} disabled={!target} onClick={merge}>
          Merge
        </Button>
      </div>
      {failure ? (
        <div className="mt-3">
          <Alert tone="error">{failure}</Alert>
        </div>
      ) : null}
    </Card>
  );
}

function Candidate({ id }: Readonly<{ id: string }>): JSX.Element {
  const load = useCallback(() => api.airdropCandidate(id), [id]);
  const { data, error, reload } = useApiData(load, cacheKey('airdrop-candidate', id));
  const [now] = useState(() => new Date());
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  return (
    <Page
      title={data.name}
      actions={
        <Link href={RADAR} className="text-sm text-zinc-400 hover:text-zinc-200">
          Back to the radar
        </Link>
      }
    >
      <Header candidate={data} now={now} />
      <Decision key={data.note} candidate={data} onSaved={reload} />
      <WhatTheChannelSays candidate={data} />
      <Card title={`Posts (${String(data.signals.length)})`} description="Newest first.">
        <ul className="divide-y divide-zinc-800">
          {data.signals.map((signal) => (
            <PostItem key={signal.id} signal={signal} />
          ))}
        </ul>
      </Card>
      <Merge candidate={data} />
    </Page>
  );
}

function CandidateFromAddress(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="error">No candidate given.</Alert>;
  return <Candidate id={id} />;
}

/** A candidate of the radar (Fase 2 A8c, ADR 0038): its posts, the decision on it, and merging. */
export default function AirdropCandidatePage(): JSX.Element {
  return (
    <CuratorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <CandidateFromAddress />
      </Suspense>
    </CuratorOnly>
  );
}
