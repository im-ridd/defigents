'use client';

import type { AirdropCardResponse, AirdropProposalResponse } from '@defigents/api-contract';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { CardForm } from '@/components/airdrops/card-form.tsx';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { Alert, Badge, Button, Card, Page } from '@/components/ui.tsx';
import { bodyOf, draftOf, EMPTY_DRAFT, withProposal, type CardDraft } from '@/lib/airdrop-draft.ts';
import { POST_KIND_LABELS } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { clearApiCache, useApiData } from '@/lib/use-api-data.ts';

const INBOX = '/airdrops/inbox';

interface Review {
  readonly proposal: AirdropProposalResponse;
  /** The card the proposal updates; null for a new card. */
  readonly card: AirdropCardResponse | null;
}

/** The form starts from the card (or an empty one) with what the post adds. */
function initialDraft({ proposal, card }: Review): CardDraft {
  const base = card ? draftOf(card) : { ...EMPTY_DRAFT, sourceUrl: proposal.postUrl ?? '' };
  return withProposal(base, proposal.project);
}

function Post({ proposal }: Readonly<{ proposal: AirdropProposalResponse }>): JSX.Element {
  return (
    <Card
      title="Post"
      description={[
        formatDate(proposal.postedAt),
        proposal.kind ? POST_KIND_LABELS[proposal.kind] : '',
        proposal.source === 'manual' ? 'pasted' : '',
      ]
        .filter((part) => part !== '')
        .join(' · ')}
      actions={
        proposal.postUrl ? (
          <a
            href={proposal.postUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="text-sm text-emerald-300 hover:underline"
          >
            Open
          </a>
        ) : null
      }
    >
      {proposal.summary ? <p className="mb-3 text-sm text-zinc-300">{proposal.summary}</p> : null}
      <p className="max-h-72 overflow-y-auto rounded-lg bg-zinc-950 p-3 text-sm break-words whitespace-pre-wrap text-zinc-400">
        {proposal.postText}
      </p>
    </Card>
  );
}

/** Approves (the card as corrected, and a timeline line) or dismisses, then back to the inbox. */
function useDecision(review: Review): {
  busy: boolean;
  error: string | null;
  approve: (draft: CardDraft, update: string) => void;
  dismiss: () => void;
} {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setError(null);
    action()
      .then(() => {
        clearApiCache();
        router.push(INBOX);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        setBusy(false);
      });
  };
  const { proposal, card } = review;
  const approve = (draft: CardDraft, update: string): void => {
    const { body, error: refusal } = bodyOf(draft);
    if (body === null) {
      setError(refusal);
      return;
    }
    run(() =>
      api.approveAirdropProposal(proposal.id, {
        projectId: card?.id ?? null,
        card: body,
        update: update.trim() === '' ? null : update.trim(),
      }),
    );
  };
  const dismiss = (): void => {
    run(() => api.dismissAirdropProposal(proposal.id));
  };
  return { busy, error, approve, dismiss };
}

function Reviewer({ review }: Readonly<{ review: Review }>): JSX.Element {
  const { proposal, card } = review;
  // A card already there gets the post's news in its timeline; a new card starts with none.
  const [update, setUpdate] = useState(card ? (proposal.summary ?? '') : '');
  const { busy, error, approve, dismiss } = useDecision(review);
  return (
    <Page
      title={card ? `Update ${card.name}` : `New card: ${proposal.name}`}
      description={
        card
          ? 'The form shows the card with what the post adds. Correct it, then approve.'
          : 'The form shows what the model read in the post. Correct it, then approve.'
      }
      actions={card ? <Badge tone="warn">Update</Badge> : <Badge tone="good">New card</Badge>}
    >
      <Post proposal={proposal} />
      <CardForm
        initial={initialDraft(review)}
        busy={busy}
        error={error}
        submitLabel="Approve"
        onSubmit={(draft) => {
          approve(draft, update);
        }}
        footer={
          <Button variant="ghost" disabled={busy} onClick={dismiss}>
            Dismiss
          </Button>
        }
      >
        <Card title="Timeline" description="A line for the card's timeline, dated and linked to the post. Optional.">
          <textarea
            rows={2}
            maxLength={4000}
            aria-label="Timeline line"
            value={update}
            onChange={(event) => {
              setUpdate(event.target.value);
            }}
            className="block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-400 focus:outline-none"
          />
        </Card>
      </CardForm>
    </Page>
  );
}

function ReviewFromAddress(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const id = useSearchParams().get('id') ?? undefined;
  const load = useCallback(async (): Promise<Review | undefined> => {
    if (id === undefined || tenantId === undefined) return undefined;
    const proposal = await api.airdropProposal(id);
    const card = proposal.projectId === null ? null : await api.airdrop(tenantId, proposal.projectId);
    return { proposal, card };
  }, [id, tenantId]);
  // Read fresh: the form starts from what is saved now.
  const { data, error } = useApiData(load);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  return <Reviewer key={data.proposal.id} review={data} />;
}

/** One proposal of the inbox (Fase 2 A2): the post, and the card it makes or changes. */
export default function AirdropReviewPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <CuratorOnly>
        <ReviewFromAddress />
      </CuratorOnly>
    </Suspense>
  );
}
