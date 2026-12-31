'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { CardForm } from '@/components/airdrops/card-form.tsx';
import { CuratorOnly } from '@/components/airdrops/curator-only.tsx';
import { LogoEditor } from '@/components/airdrops/logo.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { InfoButton } from '@/components/sheet.tsx';
import { Button, Page } from '@/components/ui.tsx';
import { bodyOf, draftOf, EMPTY_DRAFT, type CardDraft } from '@/lib/airdrop-draft.ts';
import { AIRDROPS_HREF, projectHref } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { clearApiCache, useApiData } from '@/lib/use-api-data.ts';

/** Saves the card, then opens it. */
function useSave(id: string | undefined): {
  busy: boolean;
  error: string | null;
  save: (draft: CardDraft) => void;
  remove: () => void;
} {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<string>): void => {
    setBusy(true);
    setError(null);
    action()
      .then((href) => {
        // Every page showing the catalog reads it again.
        clearApiCache();
        router.push(href);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        setBusy(false);
      });
  };
  const save = (draft: CardDraft): void => {
    const { body, error: refusal } = bodyOf(draft);
    if (body === null) {
      setError(refusal);
      return;
    }
    run(async () => {
      const saved = id === undefined ? await api.createAirdrop(body) : await api.updateAirdrop(id, body);
      return projectHref(saved.id);
    });
  };
  const remove = (): void => {
    if (id === undefined) return;
    if (!window.confirm('Delete this card, with its timeline and what every workspace noted about it?')) return;
    run(async () => {
      await api.deleteAirdrop(id);
      return AIRDROPS_HREF;
    });
  };
  return { busy, error, save, remove };
}

function Editor({ id }: Readonly<{ id: string | undefined }>): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const load = useCallback(
    () => (tenantId && id ? api.airdrop(tenantId, id) : Promise.resolve(undefined)),
    [tenantId, id],
  );
  // Read fresh, not from the cache: the form starts from what is saved now.
  const request = useApiData(load);
  const { data, reload } = request;
  const { busy, error, save, remove } = useSave(id);
  if (!data && request.error !== undefined) {
    return (
      <Page back={{ href: AIRDROPS_HREF, label: 'Airdrops' }} title="Edit card">
        <RefreshError requests={[request]} />
      </Page>
    );
  }
  if (id !== undefined && !data) return <p className="text-sm text-mute">Loading…</p>;
  return (
    <Page
      back={data ? { href: projectHref(data.id), label: data.name } : { href: AIRDROPS_HREF, label: 'Airdrops' }}
      title={data ? `Edit ${data.name}` : 'New card'}
      info={
        <InfoButton title="Cards">
          <p>The card is the same for every workspace. Tasks kept here keep what workspaces checked on them.</p>
        </InfoButton>
      }
    >
      {data ? (
        <div className="border-b border-line pb-8">
          <LogoEditor card={data} onSaved={() => void reload()} />
        </div>
      ) : null}
      <CardForm
        initial={data ? draftOf(data) : EMPTY_DRAFT}
        busy={busy}
        error={error}
        onSubmit={save}
        footer={
          id === undefined ? null : (
            <Button variant="danger" disabled={busy} onClick={remove}>
              Delete card
            </Button>
          )
        }
      />
    </Page>
  );
}

function EditorFromAddress(): JSX.Element {
  const id = useSearchParams().get('id') ?? undefined;
  return (
    <CuratorOnly>
      <Editor key={id ?? 'new'} id={id} />
    </CuratorOnly>
  );
}

/** The curator writes a card by hand (ADR 0037, A8 layout): the platform's own account only. */
export default function AirdropEditPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <EditorFromAddress />
    </Suspense>
  );
}
