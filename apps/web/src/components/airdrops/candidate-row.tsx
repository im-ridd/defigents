'use client';

import type { AirdropCandidateSummary, CandidateState } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { Badge } from '@/components/ui.tsx';
import { ageLabel, CATEGORY_LABELS, STATUS_LABELS, STATUS_TONE } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { CANDIDATE_STATE_LABELS, CANDIDATE_STATE_TONE, candidateHref, namedLongAgo } from '@/lib/radar.ts';

/** The quick decisions from the list; the others are on the candidate's page. */
const QUICK: readonly { state: Exclude<CandidateState, 'card'>; label: string }[] = [
  { state: 'analyze', label: 'Analyze' },
  { state: 'watch', label: 'Watch' },
  { state: 'ignored', label: 'Ignore' },
];

function Badges({
  candidate,
  showState,
  now,
}: Readonly<{ candidate: AirdropCandidateSummary; showState: boolean; now: Date }>): JSX.Element {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="truncate font-medium text-zinc-100">{candidate.name}</span>
      {showState ? (
        <Badge tone={CANDIDATE_STATE_TONE[candidate.state]}>{CANDIDATE_STATE_LABELS[candidate.state]}</Badge>
      ) : null}
      {candidate.status ? <Badge tone={STATUS_TONE[candidate.status]}>{STATUS_LABELS[candidate.status]}</Badge> : null}
      {candidate.category ? <Badge>{CATEGORY_LABELS[candidate.category]}</Badge> : null}
      {candidate.newPosts > 0 && candidate.state !== 'new' ? (
        <Badge tone="warn">{`${String(candidate.newPosts)} new ${candidate.newPosts === 1 ? 'post' : 'posts'}`}</Badge>
      ) : null}
      {namedLongAgo(candidate, now) ? (
        <Badge tone="bad">{`First named ${ageLabel(candidate.firstPostedAt, now)} ago`}</Badge>
      ) : null}
    </span>
  );
}

/**
 * A candidate in the radar's list: what the newest post says, when the channel named it, and the
 * quick decisions for the new ones.
 */
export function CandidateRow({
  candidate,
  now,
  showState = false,
  onChanged,
}: Readonly<{
  candidate: AirdropCandidateSummary;
  now: Date;
  showState?: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const decide = (state: Exclude<CandidateState, 'card'>): void => {
    setBusy(true);
    setFailure(null);
    api
      .updateAirdropCandidate(candidate.id, { state })
      .then(onChanged)
      .catch((error: unknown) => {
        setFailure(errorMessage(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const line = candidate.why ?? candidate.summary;
  const posts = `${String(candidate.posts)} ${candidate.posts === 1 ? 'post' : 'posts'}`;
  return (
    <li className="py-3">
      <Link href={candidateHref(candidate.id)} className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <Badges candidate={candidate} showState={showState} now={now} />
          {line ? <span className="mt-1 block text-xs text-zinc-400">{line}</span> : null}
          {candidate.note === '' ? null : (
            <span className="mt-1 block text-xs text-zinc-300">Note: {candidate.note}</span>
          )}
          {candidate.similarTo === null ? null : (
            <span className="mt-1 block text-xs text-amber-300">Maybe the same as {candidate.similarTo}</span>
          )}
        </span>
        <span className="shrink-0 text-right text-xs text-zinc-500">
          <span className="block">{formatDate(candidate.lastPostedAt)}</span>
          <span className="block">
            {posts}
            {candidate.pasted ? ' · pasted' : ''}
          </span>
        </span>
      </Link>
      {candidate.state === 'new' ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {QUICK.map((quick) => (
            <button
              key={quick.state}
              type="button"
              disabled={busy}
              onClick={() => {
                decide(quick.state);
              }}
              className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
            >
              {quick.label}
            </button>
          ))}
        </div>
      ) : null}
      {failure ? <p className="mt-1 text-xs text-rose-300">{failure}</p> : null}
    </li>
  );
}
