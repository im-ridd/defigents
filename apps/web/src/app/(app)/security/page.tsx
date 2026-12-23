'use client';

import type { DeviceLinkResponse, SecurityResponse } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { QrCode } from '@/components/qr-code.tsx';
import { RecoveryCodesPanel } from '@/components/recovery-codes.tsx';
import { Alert, Badge, Button, Card, Field, Fold, Page, ShowMore } from '@/components/ui.tsx';
import { WorkspaceLog } from '@/components/workspace-log.tsx';
import { api } from '@/lib/api.ts';
import { describeDevice, eventLabel, formatDateTime, sessionMethodLabel } from '@/lib/format.ts';
import { createPasskey, errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';
import { useKeyedAction, type Act } from '@/lib/use-keyed-action.ts';

/** Of the account's latest events, those shown before asking for the others. */
const LATEST = 5;

function PasskeysCard({
  data,
  busy,
  act,
}: Readonly<{ data: SecurityResponse; busy: string | null; act: Act }>): JSX.Element {
  const [name, setName] = useState('');
  const onlyOne = data.passkeys.length <= 1;

  const add = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    act('add', async () => {
      const start = await withReauth(() => api.addPasskeyOptions());
      await api.addPasskeyVerify(start.flowId, name, await createPasskey(start.options));
      setName('');
    });
  };

  const remove = (id: string, label: string): void => {
    if (window.confirm(`Remove the passkey "${label}"? You will no longer be able to sign in with it.`)) {
      act(`remove:${id}`, () => withReauth(() => api.removePasskey(id)));
    }
  };

  return (
    <Card
      title="Passkey"
      description="The devices you can sign in with. Keep at least two, for example your computer and your phone."
    >
      <ul className="divide-y divide-zinc-800">
        {data.passkeys.map((passkey) => (
          <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium text-zinc-100">{passkey.name}</p>
              <p className="text-xs text-zinc-500">
                {passkey.deviceType === 'multiDevice' ? 'Synced' : 'Device-bound'} · created{' '}
                {formatDateTime(passkey.createdAt)} · last used {formatDateTime(passkey.lastUsedAt)}
              </p>
            </div>
            <Button
              variant="danger"
              busy={busy === `remove:${passkey.id}`}
              disabled={onlyOne}
              title={onlyOne ? 'Add another one before removing this one' : undefined}
              onClick={() => {
                remove(passkey.id, passkey.name);
              }}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <Field
            label="New passkey"
            placeholder="e.g. Phone, YubiKey"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            maxLength={80}
            required
          />
        </div>
        <Button type="submit" busy={busy === 'add'}>
          Add passkey
        </Button>
      </form>
    </Card>
  );
}

function AddDeviceCard({ busy, act }: Readonly<{ busy: string | null; act: Act }>): JSX.Element {
  const [link, setLink] = useState<DeviceLinkResponse | null>(null);
  const [copied, setCopied] = useState(false);

  const show = (): void => {
    act('device-link', async () => {
      setCopied(false);
      setLink(await withReauth(() => api.createDeviceLink()));
    });
  };

  const copy = (url: string): void => {
    navigator.clipboard.writeText(url).then(
      () => {
        setCopied(true);
      },
      () => undefined,
    );
  };

  return (
    <Card
      title="Add a device"
      description="Use DeFiGents on your phone too, with your fingerprint or PIN: scan the code with the phone's camera."
      actions={
        link ? null : (
          <Button variant="secondary" busy={busy === 'device-link'} onClick={show}>
            Show QR code
          </Button>
        )
      }
    >
      {link ? (
        <div className="flex flex-wrap items-center gap-6">
          <QrCode value={link.url} label="QR code to add a device" />
          <div className="min-w-56 flex-1 space-y-3 text-sm text-zinc-300">
            <p>
              Open the camera on your phone and point it at the code, then follow the link. It works once, until{' '}
              {formatDateTime(link.expiresAt)}.
            </p>
            <p className="text-xs text-zinc-500">
              Adding a computer from your phone? Copy the link and open it on the computer.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  copy(link.url);
                }}
              >
                {copied ? 'Copied' : 'Copy link'}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setLink(null);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}

function RecoveryCard({
  remaining,
  busy,
  act,
}: Readonly<{ remaining: number; busy: string | null; act: Act }>): JSX.Element {
  const [codes, setCodes] = useState<string[] | null>(null);

  const regenerate = (): void => {
    if (window.confirm('Your current codes will stop working. Continue?')) {
      act('codes', async () => {
        setCodes(await withReauth(() => api.regenerateRecoveryCodes()));
      });
    }
  };

  return (
    <Card
      title="Recovery codes"
      description={`${String(remaining)} of 10 left. Each one works for a single sign-in.`}
      actions={
        codes ? null : (
          <Button variant="secondary" busy={busy === 'codes'} onClick={regenerate}>
            Generate new codes
          </Button>
        )
      }
    >
      {codes ? (
        <RecoveryCodesPanel
          codes={codes}
          onDone={() => {
            setCodes(null);
          }}
        />
      ) : null}
      {!codes && remaining <= 3 ? <Alert tone="warning">Only a few codes left: generate new ones.</Alert> : null}
    </Card>
  );
}

function SessionsCard({
  data,
  busy,
  act,
}: Readonly<{ data: SecurityResponse; busy: string | null; act: Act }>): JSX.Element {
  return (
    <Card title="Active sessions" description="If you do not recognize a session, end it and check your passkeys.">
      <ul className="divide-y divide-zinc-800">
        {data.sessions.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="flex items-center gap-2 font-medium text-zinc-100">
                {describeDevice(session.userAgent)}
                {session.current ? <Badge tone="good">this session</Badge> : null}
              </p>
              <p className="text-xs text-zinc-500">
                {session.ip ?? 'Unknown IP'} · via {sessionMethodLabel(session.method)} · active{' '}
                {formatDateTime(session.lastSeenAt)}
              </p>
            </div>
            {session.current ? null : (
              <Button
                variant="danger"
                busy={busy === `session:${session.id}`}
                onClick={() => {
                  act(`session:${session.id}`, () => api.revokeSession(session.id));
                }}
              >
                End
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ActivityCard({ events }: Readonly<{ events: SecurityResponse['events'] }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const shown = open ? events : events.slice(0, LATEST);
  return (
    <Card title="Recent activity" description="Sign-ins and changes to how you sign in.">
      <ul className="space-y-2 text-sm">
        {shown.map((event, index) => (
          <li key={`${event.createdAt}-${String(index)}`} className="flex flex-wrap justify-between gap-2">
            <span className="text-zinc-200">{eventLabel(event.type)}</span>
            <span className="text-zinc-500">
              {formatDateTime(event.createdAt)} · {describeDevice(event.userAgent)} · {event.ip ?? '—'}
            </span>
          </li>
        ))}
      </ul>
      <ShowMore
        hidden={events.length - shown.length}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      />
    </Card>
  );
}

export default function SecurityPage(): JSX.Element {
  const { me, refresh: refreshSession } = useSession();
  const { data, error: loadError, reload } = useApiData(api.security);
  const { busy, error, act } = useKeyedAction(() => Promise.all([reload(), refreshSession()]));

  if (!data) {
    return loadError === undefined ? (
      <p className="text-sm text-zinc-500">Loading…</p>
    ) : (
      <Alert tone="error">{errorMessage(loadError)}</Alert>
    );
  }

  return (
    <Page title="Security" description="How you sign in, and what happened in your account.">
      {me.session.method === 'recovery' ? (
        <Alert tone="warning">You signed in with a recovery code: add a new passkey now.</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <AddDeviceCard busy={busy} act={act} />
      <PasskeysCard data={data} busy={busy} act={act} />
      <RecoveryCard remaining={data.recoveryCodesRemaining} busy={busy} act={act} />
      <SessionsCard data={data} busy={busy} act={act} />
      <ActivityCard events={data.events} />
      <Fold
        title="Workspace log"
        hint="Every important action, recorded for good: each entry seals the one before, so any change would show."
      >
        <WorkspaceLog />
      </Fold>
    </Page>
  );
}
