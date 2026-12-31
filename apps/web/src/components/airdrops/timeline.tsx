'use client';

import type { AirdropUpdateView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Empty, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { Part } from './rows.tsx';

function AddUpdate({ projectId, onSaved }: Readonly<{ projectId: string; onSaved: () => Promise<void> }>): JSX.Element {
  const [text, setText] = useState('');
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    setBusy(true);
    setError(null);
    api
      .addAirdropUpdate(projectId, { text: text.trim(), sourceUrl: source.trim() === '' ? null : source.trim() })
      .then(async () => {
        setText('');
        setSource('');
        await onSaved();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form
      className="mt-4 space-y-3 border-t border-line pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm">
        <span className="font-medium text-ink">New update</span>
        <textarea
          rows={2}
          maxLength={4000}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
          className="mt-1.5 block w-full rounded-lg border border-edge bg-page px-3 py-2 text-ink focus:border-accent focus:outline-none"
        />
      </label>
      <Field
        label="Source (optional)"
        type="url"
        placeholder="https://t.me/…"
        value={source}
        onChange={(event) => {
          setSource(event.target.value);
        }}
      />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" variant="secondary" busy={busy} disabled={text.trim() === ''}>
        Add update
      </Button>
    </form>
  );
}

/** News about the card, newest first: by hand for now, from the channel later (A2). */
export function Timeline({
  projectId,
  updates,
  curator,
  onSaved,
}: Readonly<{
  projectId: string;
  updates: readonly AirdropUpdateView[];
  curator: boolean;
  onSaved: () => Promise<void>;
}>): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const remove = (updateId: string): void => {
    if (!window.confirm('Delete this update?')) return;
    setError(null);
    api
      .deleteAirdropUpdate(projectId, updateId)
      .then(() => onSaved())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  return (
    <Part title="Timeline">
      {updates.length === 0 ? <Empty>No updates yet.</Empty> : null}
      <ol className="space-y-3">
        {updates.map((u) => (
          <li key={u.id} className="border-l-2 border-line pl-3 text-sm">
            <p className="text-xs text-mute">
              {formatDate(u.postedAt)}
              {u.sourceUrl ? (
                <>
                  {' · '}
                  <a href={u.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:text-sub">
                    source
                  </a>
                </>
              ) : null}
              {curator ? (
                <button
                  type="button"
                  className="ml-2 text-mute hover:text-loss"
                  onClick={() => {
                    remove(u.id);
                  }}
                >
                  Delete
                </button>
              ) : null}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap text-ink">{u.text}</p>
          </li>
        ))}
      </ol>
      {error ? (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
      {curator ? <AddUpdate projectId={projectId} onSaved={onSaved} /> : null}
    </Part>
  );
}
