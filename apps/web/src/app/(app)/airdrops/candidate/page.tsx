'use client';

import type { AirdropCandidateResponse, AirdropProposalView, CandidateState } from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { Picker } from '@/components/picker.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Badge, Button, Columns, Page, Section, Toggle } from '@/components/ui.tsx';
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
      <p className="text-sm text-sub">
        {named} · last {formatDate(candidate.lastPostedAt)} · {candidate.posts}{' '}
        {candidate.posts === 1 ? 'post' : 'posts'}
      </p>
      {candidate.similarTo === null ? null : (
        <p className="text-sm text-warn">Maybe the same as {candidate.similarTo}: merge it below if so.</p>
      )}
      {candidate.projectId === null ? null : (
        <Link href={`/airdrops/project?id=${candidate.projectId}`} className="text-sm text-accent underline">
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
    <Section title="Decision" hint="To analyze: we research it and write the card together.">
      <div className="space-y-4">
        {candidate.state === 'card' ? (
          <p className="text-sm text-sub">A card was written from it.</p>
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
          <span className="font-medium text-ink">Note</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            className="mt-1.5 block w-full rounded-lg border border-edge bg-page px-3 py-2 text-ink focus:border-accent focus:outline-none"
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
    </Section>
  );
}

/** What the posts say about it: the tasks of the newest post that names some, and every link. */
function WhatTheChannelSays({ candidate }: Readonly<{ candidate: AirdropCandidateResponse }>): JSX.Element | null {
  const tasks = candidate.signals.find((signal) => signal.project.tasks.length > 0)?.project.tasks ?? [];
  const links = [...new Set(candidate.signals.flatMap((signal) => signal.project.links))];
  if (candidate.why === null && tasks.length === 0 && links.length === 0) return null;
  return (
    <Section title="What the channel says" hint="Read by the model from the posts: check it in the posts below.">
      <div className="space-y-3 text-sm">
        {candidate.why ? <p className="text-sub">{candidate.why}</p> : null}
        {tasks.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-sub">
            {tasks.map((task) => (
              <li key={task}>{task}</li>
            ))}
          </ul>
        ) : null}
        {links.length > 0 ? (
          <ul className="space-y-1">
            {links.map((link) => (
              <li key={link} className="truncate">
                <a href={link} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">
                  {link}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Section>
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
      <div className="flex items-start justify-between gap-3 text-xs text-mute">
        <span>{facts.join(' · ')}</span>
        {signal.postUrl ? (
          <a href={signal.postUrl} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">
            Open
          </a>
        ) : null}
      </div>
      {signal.summary ? <p className="text-sm text-sub">{signal.summary}</p> : null}
      <details>
        <summary className="cursor-pointer text-xs text-sub">Post text</summary>
        <p className="mt-2 max-h-72 overflow-y-auto rounded-lg bg-raised p-3 text-sm break-words whitespace-pre-wrap text-sub">
          {signal.postText}
        </p>
      </details>
    </li>
  );
}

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
    <Section title="Same project as…" hint="A duplicate, or news about a card we have: merge it there.">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <Picker
            label="Merge into"
            hideLabel
            search="Search a project"
            value={chosen}
            options={candidate.targets.map((t) => ({
              value: `${t.kind}:${t.id}`,
              label: t.similar ? `★ ${t.name}` : t.name,
              note: t.kind === 'card' ? 'card' : 'candidate',
            }))}
            onChange={setChosen}
          />
        </div>
        <Button variant="secondary" busy={busy} disabled={!target} onClick={merge}>
          Merge
        </Button>
      </div>
      {failure ? (
        <div className="mt-3">
          <Alert tone="error">{failure}</Alert>
        </div>
      ) : null}
    </Section>
  );
}

function Candidate({ id }: Readonly<{ id: string }>): JSX.Element {
  const load = useCallback(() => api.airdropCandidate(id), [id]);
  const candidate = useApiData(load, cacheKey('airdrop-candidate', id));
  const { data, reload } = candidate;
  const [now] = useState(() => new Date());
  if (!data) {
    if (candidate.error !== undefined) return <RefreshError requests={[candidate]} />;
    return <p className="text-sm text-mute">Loading…</p>;
  }
  return (
    <Page width="full" back={{ href: RADAR, label: 'Radar' }} title={data.name}>
      <RefreshError requests={[candidate]} />
      <Header candidate={data} now={now} />
      <Columns
        side={
          <>
            <Decision key={data.note} candidate={data} onSaved={reload} />
            <Merge candidate={data} />
          </>
        }
        last={
          <Section title="Posts" count={data.signals.length} hint="Newest first.">
            <ul className="divide-y divide-line">
              {data.signals.map((signal) => (
                <PostItem key={signal.id} signal={signal} />
              ))}
            </ul>
          </Section>
        }
      >
        <WhatTheChannelSays candidate={data} />
      </Columns>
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
      <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
        <CandidateFromAddress />
      </Suspense>
    </CuratorOnly>
  );
}
