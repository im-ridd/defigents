'use client';

import { useState, type JSX } from 'react';
import { Alert, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';

/** An airdrop found elsewhere: pasted here, read by the same model, on the radar like the channel's posts. */
export function AddFromText({ onSaved }: Readonly<{ onSaved: () => Promise<void> }>): JSX.Element {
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
