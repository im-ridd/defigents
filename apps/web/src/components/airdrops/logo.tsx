'use client';

import { LOGO_MAX_BYTES, logoMime, type AirdropCardResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card } from '@/components/ui.tsx';
import { logoUrl } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';

const SIZES = { small: 'size-10 text-sm', large: 'size-16 text-xl' } as const;

/** The first letters of the name, for a card without a logo. */
const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

/** A card's logo (A8), served by our API; the initials of the name while it has none. Decoration only. */
export function ProjectLogo({
  projectId,
  name,
  version,
  size = 'small',
}: Readonly<{ projectId: string; name: string; version: string | null; size?: keyof typeof SIZES }>): JSX.Element {
  const [failed, setFailed] = useState(false);
  const box = `${SIZES[size]} shrink-0 rounded-xl`;
  if (version === null || failed) {
    return (
      <span aria-hidden className={`${box} flex items-center justify-center bg-zinc-800 font-semibold text-zinc-400`}>
        {initials(name)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- served by our API behind the session, which the image optimizer does not have
    <img
      src={logoUrl(projectId, version)}
      alt=""
      aria-hidden
      onError={() => {
        setFailed(true);
      }}
      className={`${box} bg-zinc-800 object-cover`}
    />
  );
}

/** A file read as base64, without the `data:` prefix. */
function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      resolve(text.slice(text.indexOf(',') + 1));
    };
    reader.onerror = () => {
      reject(new Error('The file could not be read'));
    };
    reader.readAsDataURL(file);
  });
}

/** The curator sets or removes a card's logo: PNG, JPEG or WebP up to 256 KB (never SVG). */
export function LogoEditor({
  card,
  onSaved,
}: Readonly<{ card: AirdropCardResponse; onSaved: () => void }>): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setError(null);
    action()
      .then(onSaved)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const upload = (file: File | undefined): void => {
    if (file === undefined) return;
    const mime = logoMime.safeParse(file.type);
    if (!mime.success || file.size > LOGO_MAX_BYTES) {
      setError('Choose a PNG, JPEG or WebP image of at most 256 KB.');
      return;
    }
    run(async () => api.setAirdropLogo(card.id, { mime: mime.data, data: await base64Of(file) }));
  };
  return (
    <Card title="Logo">
      <div className="flex flex-wrap items-center gap-4">
        <ProjectLogo projectId={card.id} name={card.name} version={card.logoVersion} size="large" />
        <label className="cursor-pointer rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-700">
          {card.logoVersion === null ? 'Upload logo' : 'Replace logo'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              upload(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
        {card.logoVersion === null ? null : (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              run(() => api.deleteAirdropLogo(card.id));
            }}
          >
            Remove
          </Button>
        )}
      </div>
      {error ? (
        <div className="mt-3">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </Card>
  );
}
