'use client';

import type { CreateInviteResponse, InvitesResponse, InviteStatus, InviteSummary } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Switch } from '@/components/switch.tsx';
import { Alert, Badge, type BadgeProps, Button, Field, Page, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useApiData } from '@/lib/use-api-data.ts';

const STATUS: Readonly<Record<InviteStatus, { label: string; tone: NonNullable<BadgeProps['tone']> }>> = {
  pending: { label: 'Waiting', tone: 'neutral' },
  used: { label: 'Joined', tone: 'info' },
  expired: { label: 'Expired', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'neutral' },
};

const HEADER = { title: 'Sign-up and invites' } as const;

/** The link of a new invite, shown once: the server keeps only its hash. */
function NewInviteLink({ created, onDone }: Readonly<{ created: CreateInviteResponse; onDone: () => void }>) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard.writeText(created.url).then(
      () => {
        setCopied(true);
      },
      () => undefined,
    );
  };

  return (
    <div className="space-y-3">
      <Alert tone="warning">
        Send this link to {created.invite.note ?? 'the person you are inviting'}. It works once, until{' '}
        {formatDateTime(created.invite.expiresAt)}. <strong>It will not be shown again.</strong>
      </Alert>
      <p className="rounded-md bg-strong px-3 py-2 font-mono text-xs break-all text-ink">{created.url}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>
        <Button variant="secondary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** While it is on, whoever reaches the site makes an account alone, and nobody needs an invite. */
function OpenSignup({
  signup,
  busy,
  onChoose,
}: Readonly<{ signup: InvitesResponse['signup']; busy: boolean; onChoose: (open: boolean) => void }>): JSX.Element {
  return (
    <Section title="Sign-up">
      <Switch
        label="Anyone can create an account"
        hint="Whoever can open this site, up to 50 people a day. Each has their own wallets, and never sees yours."
        checked={signup.open}
        disabled={busy}
        onChange={onChoose}
      />
      {signup.open ? (
        <p className="text-sm text-sub">
          The address to give them:
          <span className="block font-mono text-xs break-all text-ink">{signup.url}</span>
        </p>
      ) : null}
    </Section>
  );
}

function InviteRow({
  invite,
  busy,
  onRevoke,
}: Readonly<{ invite: InviteSummary; busy: boolean; onRevoke: (invite: InviteSummary) => void }>): JSX.Element {
  const status = STATUS[invite.status];
  const when =
    invite.status === 'used' && invite.usedAt !== null
      ? `joined ${formatDateTime(invite.usedAt)}`
      : `created ${formatDateTime(invite.createdAt)} · expires ${formatDateTime(invite.expiresAt)}`;
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="flex items-center gap-2 font-medium text-ink">
          {invite.note ?? 'Invite'}
          <Badge tone={status.tone}>{status.label}</Badge>
        </p>
        <p className="text-xs text-mute">{when}</p>
      </div>
      {invite.status === 'pending' ? (
        <Button
          variant="danger"
          className="shrink-0"
          busy={busy}
          onClick={() => {
            onRevoke(invite);
          }}
        >
          Revoke
        </Button>
      ) : null}
    </li>
  );
}

export default function InvitesPage(): JSX.Element {
  const invites = useApiData(api.invites);
  const { data, reload } = invites;
  const [note, setNote] = useState('');
  const [created, setCreated] = useState<CreateInviteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = (key: string, action: () => Promise<unknown>): void => {
    setBusy(key);
    setError(null);
    action()
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(null);
        void reload();
      });
  };

  const create = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    run('create', async () => {
      setCreated(await withReauth(() => api.createInvite(note.trim())));
      setNote('');
    });
  };

  const revoke = (invite: InviteSummary): void => {
    const whom = invite.note === null ? '' : ' for ' + invite.note;
    if (window.confirm(`Revoke the invite${whom}? The link will stop working.`)) {
      run(`revoke:${invite.id}`, () => api.revokeInvite(invite.id));
    }
  };

  if (!data) {
    return (
      <Page {...HEADER}>
        <RefreshError requests={[invites]} />
        {invites.error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
      </Page>
    );
  }

  const pending = data.invites.filter((invite) => invite.status === 'pending').length;

  return (
    <Page {...HEADER}>
      <RefreshError requests={[invites]} />
      {error ? <Alert tone="error">{error}</Alert> : null}
      {data.allowed ? (
        <OpenSignup
          signup={data.signup}
          busy={busy === 'signup'}
          onChoose={(open) => {
            run('signup', () => withReauth(() => api.chooseSignup(open)));
          }}
        />
      ) : null}
      {data.allowed ? (
        <Section
          title="New invite"
          hint="The link creates a separate account with its own wallets: they will not see yours, and you will not see theirs."
        >
          {created ? (
            <NewInviteLink
              created={created}
              onDone={() => {
                setCreated(null);
              }}
            />
          ) : (
            <form onSubmit={create} className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <Field
                  label="Who is it for? (optional)"
                  placeholder="e.g. Marco"
                  value={note}
                  onChange={(event) => {
                    setNote(event.target.value);
                  }}
                  maxLength={60}
                />
              </div>
              <Button type="submit" busy={busy === 'create'} disabled={pending >= data.maxPending}>
                Create invite link
              </Button>
            </form>
          )}
          {pending >= data.maxPending && !created ? (
            <p className="mt-3 text-xs text-mute">
              {String(data.maxPending)} invites are waiting: revoke one to create another.
            </p>
          ) : null}
        </Section>
      ) : (
        <Alert tone="info">Only the account that set up this site can invite people.</Alert>
      )}
      {data.invites.length > 0 ? (
        <Section title="Who joined" count={data.invites.length}>
          <ul className="divide-y divide-line text-sm">
            {data.invites.map((invite) => (
              <InviteRow key={invite.id} invite={invite} busy={busy === `revoke:${invite.id}`} onRevoke={revoke} />
            ))}
          </ul>
        </Section>
      ) : null}
    </Page>
  );
}
