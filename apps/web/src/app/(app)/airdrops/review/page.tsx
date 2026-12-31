'use client';

import type { AirdropCardResponse, AirdropProposalGroupResponse, AirdropProposalView } from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { CardForm } from '@/components/airdrops/card-form.tsx';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { InfoButton } from '@/components/sheet.tsx';
import { Alert, Badge, Button, Page, Section } from '@/components/ui.tsx';
import { bodyOf, draftOf, EMPTY_DRAFT, withProposal, type CardDraft } from '@/lib/airdrop-draft.ts';
import { POST_KIND_LABELS, reviewHref } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { clearApiCache, useApiData } from '@/lib/use-api-data.ts';

const RADAR = '/airdrops/radar';

interface Review {
  readonly group: AirdropProposalGroupResponse;
  /** The card the group updates; null for a new card. */
  readonly card: AirdropCardResponse | null;
  /** The curator chose the card (a similar one): the worker had not matched it. */
  readonly chosen: boolean;
}

/** The timeline line of each post, by proposal. */
type Lines = Readonly<Record<string, string>>;

/**
 * The form starts from the card (or an empty one) with what each post adds, oldest first: the
 * newest status wins, lists gather what every post names.
 */
function initialDraft({ group, card }: Review): CardDraft {
  const base = card ? draftOf(card) : { ...EMPTY_DRAFT, sourceUrl: group.proposals[0]?.postUrl ?? '' };
  return group.proposals.reduce((draft, proposal) => withProposal(draft, proposal.project), base);
}

/** Each post's news goes in the timeline; the post that makes a new card starts it with none. */
function initialLines({ group, card }: Review): Lines {
  return Object.fromEntries(
    group.proposals.map((proposal, index) => [
      proposal.id,
      card === null && index === 0 ? '' : (proposal.summary ?? ''),
    ]),
  );
}

function PostItem({
  proposal,
  open,
  line,
  onLine,
  onLeaveOut,
  busy,
}: Readonly<{
  proposal: AirdropProposalView;
  open: boolean;
  line: string;
  onLine: (text: string) => void;
  /** Absent when the post is the group's only one. */
  onLeaveOut?: (() => void) | undefined;
  busy: boolean;
}>): JSX.Element {
  const facts = [
    formatDate(proposal.postedAt),
    proposal.kind ? POST_KIND_LABELS[proposal.kind] : '',
    proposal.source === 'manual' ? 'pasted' : '',
  ].filter((part) => part !== '');
  return (
    <li className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3 text-xs text-mute">
        <span>{facts.join(' · ')}</span>
        <span className="flex shrink-0 gap-3">
          {proposal.postUrl ? (
            <a
              href={proposal.postUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-accent hover:underline"
            >
              Open
            </a>
          ) : null}
          {onLeaveOut ? (
            <button
              type="button"
              disabled={busy}
              onClick={onLeaveOut}
              className="text-sub hover:text-ink disabled:opacity-50"
            >
              Dismiss post
            </button>
          ) : null}
        </span>
      </div>
      {proposal.summary ? <p className="text-sm text-sub">{proposal.summary}</p> : null}
      <details open={open}>
        <summary className="cursor-pointer text-xs text-sub">Post text</summary>
        <p className="mt-2 max-h-72 overflow-y-auto rounded-lg bg-raised p-3 text-sm break-words whitespace-pre-wrap text-sub">
          {proposal.postText}
        </p>
      </details>
      <textarea
        rows={2}
        maxLength={4000}
        aria-label="Timeline line"
        placeholder="Timeline line (optional)"
        value={line}
        onChange={(event) => {
          onLine(event.target.value);
        }}
        className="block w-full rounded-lg border border-edge bg-page px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
      />
    </li>
  );
}

/** Approves (the card as corrected, a timeline line per post) or dismisses, then back to the radar. */
function useDecision(review: Review): {
  busy: boolean;
  error: string | null;
  approve: (draft: CardDraft, lines: Lines) => void;
  dismiss: () => void;
  leaveOut: (proposalId: string) => void;
} {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>, next: string): void => {
    setBusy(true);
    setError(null);
    action()
      .then(() => {
        clearApiCache();
        router.push(next);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        setBusy(false);
      });
  };
  const { group, card } = review;
  const ids = group.proposals.map((proposal) => proposal.id);
  const approve = (draft: CardDraft, lines: Lines): void => {
    const { body, error: refusal } = bodyOf(draft);
    if (body === null) {
      setError(refusal);
      return;
    }
    const proposals = ids.map((id) => {
      const line = (lines[id] ?? '').trim();
      return { id, update: line === '' ? null : line };
    });
    run(() => api.approveAirdropProposal(group.id, { projectId: card?.id ?? null, card: body, proposals }), RADAR);
  };
  const dismiss = (): void => {
    run(() => api.dismissAirdropProposals(group.id, { ids }), RADAR);
  };
  // A post about another project: dismissed alone, and the review goes on with the others.
  const leaveOut = (proposalId: string): void => {
    const rest = ids.find((id) => id !== proposalId);
    run(
      () => api.dismissAirdropProposals(proposalId, { ids: [proposalId] }),
      rest === undefined ? RADAR : reviewHref(rest),
    );
  };
  return { busy, error, approve, dismiss, leaveOut };
}

/**
 * A new group whose name looks like a card's (A7): it may be news about that card ("VAR" for
 * Variational). The curator decides; reviewing it as news reloads the form from the card.
 */
function SameProject({ review }: Readonly<{ review: Review }>): JSX.Element | null {
  const { group, card, chosen } = review;
  if (chosen && card) {
    return (
      <Alert tone="info">
        Reviewed as news about {card.name}.{' '}
        <Link href={reviewHref(group.id)} className="underline">
          Review as a new card instead
        </Link>
      </Alert>
    );
  }
  if (card || group.similarCards.length === 0) return null;
  return (
    <Alert tone="warning">
      <span className="block">Maybe the same project as a card already there:</span>
      <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {group.similarCards.map((similar) => (
          <Link key={similar.id} href={`${reviewHref(group.id)}&card=${similar.id}`} className="underline">
            Review as news about {similar.name}
          </Link>
        ))}
      </span>
    </Alert>
  );
}

function Reviewer({ review }: Readonly<{ review: Review }>): JSX.Element {
  const { group, card } = review;
  const [lines, setLines] = useState<Lines>(() => initialLines(review));
  const { busy, error, approve, dismiss, leaveOut } = useDecision(review);
  const several = group.proposals.length > 1;
  return (
    <Page
      back={{ href: RADAR, label: 'Radar' }}
      title={card ? `Update ${card.name}` : `New card: ${group.name}`}
      info={
        <InfoButton title="Reviews">
          <p>
            {card
              ? 'The form shows the card with what the posts add. Correct it, then approve.'
              : 'The form shows what the model read in the posts. Correct it, then approve.'}
          </p>
        </InfoButton>
      }
      actions={card ? <Badge tone="warn">Update</Badge> : <Badge tone="info">New card</Badge>}
    >
      <SameProject review={review} />
      <Section
        title={several ? 'Posts' : 'Post'}
        count={several ? group.proposals.length : undefined}
        hint="Oldest first. Each post can add a line to the card's timeline, dated and linked to it."
      >
        <ul className="divide-y divide-line">
          {group.proposals.map((proposal) => (
            <PostItem
              key={proposal.id}
              proposal={proposal}
              open={!several}
              line={lines[proposal.id] ?? ''}
              onLine={(text) => {
                setLines((current) => ({ ...current, [proposal.id]: text }));
              }}
              onLeaveOut={
                several
                  ? () => {
                      leaveOut(proposal.id);
                    }
                  : undefined
              }
              busy={busy}
            />
          ))}
        </ul>
      </Section>
      <CardForm
        initial={initialDraft(review)}
        busy={busy}
        error={error}
        submitLabel="Approve"
        onSubmit={(draft) => {
          approve(draft, lines);
        }}
        footer={
          <Button variant="ghost" disabled={busy} onClick={dismiss}>
            {several ? 'Dismiss all' : 'Dismiss'}
          </Button>
        }
      />
    </Page>
  );
}

function ReviewFromAddress(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const params = useSearchParams();
  const id = params.get('id') ?? undefined;
  // A card the curator chose among the similar ones (A7).
  const chosenId = params.get('card');
  const load = useCallback(async (): Promise<Review | undefined> => {
    if (id === undefined || tenantId === undefined) return undefined;
    const group = await api.airdropProposalGroup(id);
    const chosen = group.projectId === null && group.similarCards.some((c) => c.id === chosenId);
    const target = chosen ? chosenId : group.projectId;
    const card = target === null ? null : await api.airdrop(tenantId, target);
    return { group, card, chosen };
  }, [id, tenantId, chosenId]);
  // Read fresh: the form starts from what is saved now.
  const request = useApiData(load);
  const { data } = request;
  if (!data && request.error !== undefined) {
    return (
      <Page back={{ href: RADAR, label: 'Radar' }} title="Review">
        <RefreshError requests={[request]} />
      </Page>
    );
  }
  if (!data) return <p className="text-sm text-mute">Loading…</p>;
  return <Reviewer key={`${data.group.proposals.map((p) => p.id).join()}/${data.card?.id ?? ''}`} review={data} />;
}

/** One project of the inbox (Fase 2 A2): its posts, and the card they make or change. */
export default function AirdropReviewPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <CuratorOnly>
        <ReviewFromAddress />
      </CuratorOnly>
    </Suspense>
  );
}
