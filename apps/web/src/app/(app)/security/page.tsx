'use client';

import type { SecurityResponse } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { RecoveryCodesPanel } from '@/components/recovery-codes.tsx';
import { Alert, Badge, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { describeDevice, eventLabel, formatDateTime, sessionMethodLabel } from '@/lib/format.ts';
import { createPasskey, errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';

type Act = (key: string, action: () => Promise<unknown>) => void;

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
    if (window.confirm(`Rimuovere la passkey "${label}"? Non potrai più usarla per accedere.`)) {
      act(`remove:${id}`, () => withReauth(() => api.removePasskey(id)));
    }
  };

  return (
    <Card
      title="Passkey"
      description="I dispositivi con cui puoi accedere. Tienine almeno due: ad esempio computer e telefono."
    >
      <ul className="divide-y divide-zinc-800">
        {data.passkeys.map((passkey) => (
          <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium text-zinc-100">{passkey.name}</p>
              <p className="text-xs text-zinc-500">
                {passkey.deviceType === 'multiDevice' ? 'Sincronizzata' : 'Legata al dispositivo'} · creata{' '}
                {formatDateTime(passkey.createdAt)} · ultimo uso {formatDateTime(passkey.lastUsedAt)}
              </p>
            </div>
            <Button
              variant="danger"
              busy={busy === `remove:${passkey.id}`}
              disabled={onlyOne}
              title={onlyOne ? "Aggiungine un'altra prima di rimuovere questa" : undefined}
              onClick={() => {
                remove(passkey.id, passkey.name);
              }}
            >
              Rimuovi
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <Field
            label="Nuova passkey"
            placeholder="Es. Telefono, YubiKey"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            maxLength={80}
            required
          />
        </div>
        <Button type="submit" busy={busy === 'add'}>
          Aggiungi passkey
        </Button>
      </form>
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
    if (window.confirm('I codici attuali smetteranno di funzionare. Continuare?')) {
      act('codes', async () => {
        setCodes(await withReauth(() => api.regenerateRecoveryCodes()));
      });
    }
  };

  return (
    <Card
      title="Codici di recupero"
      description={`Ne restano ${String(remaining)} su 10. Ognuno vale per un solo accesso.`}
      actions={
        codes ? null : (
          <Button variant="secondary" busy={busy === 'codes'} onClick={regenerate}>
            Genera nuovi codici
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
      {!codes && remaining <= 3 ? <Alert tone="warning">Restano pochi codici: generane di nuovi.</Alert> : null}
    </Card>
  );
}

function SessionsCard({
  data,
  busy,
  act,
}: Readonly<{ data: SecurityResponse; busy: string | null; act: Act }>): JSX.Element {
  return (
    <Card title="Sessioni attive" description="Se non riconosci un accesso, terminalo e controlla le passkey.">
      <ul className="divide-y divide-zinc-800">
        {data.sessions.map((session) => (
          <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="flex items-center gap-2 font-medium text-zinc-100">
                {describeDevice(session.userAgent)}
                {session.current ? <Badge tone="good">questa sessione</Badge> : null}
              </p>
              <p className="text-xs text-zinc-500">
                {session.ip ?? 'IP sconosciuto'} · via {sessionMethodLabel(session.method)} · attiva{' '}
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
                Termina
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ActivityCard({ events }: Readonly<{ events: SecurityResponse['events'] }>): JSX.Element {
  return (
    <Card title="Attività recente">
      <ul className="space-y-2 text-sm">
        {events.map((event, index) => (
          <li key={`${event.createdAt}-${String(index)}`} className="flex flex-wrap justify-between gap-2">
            <span className="text-zinc-200">{eventLabel(event.type)}</span>
            <span className="text-zinc-500">
              {formatDateTime(event.createdAt)} · {describeDevice(event.userAgent)} · {event.ip ?? '—'}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function SecurityPage(): JSX.Element {
  const { me, refresh: refreshSession } = useSession();
  const { data, error: loadError, reload } = useApiData(api.security);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Runs an action with a busy marker; shows errors at the top and reloads the page data afterwards. */
  const act: Act = (key, action) => {
    setBusy(key);
    setError(null);
    action()
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(null);
        void Promise.all([reload(), refreshSession()]);
      });
  };

  if (!data) {
    return loadError === undefined ? (
      <p className="text-sm text-zinc-500">Caricamento…</p>
    ) : (
      <Alert tone="error">{errorMessage(loadError)}</Alert>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Sicurezza</h1>
      {me.session.method === 'recovery' ? (
        <Alert tone="warning">Sei entrato con un codice di recupero: aggiungi subito una nuova passkey.</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <PasskeysCard data={data} busy={busy} act={act} />
      <RecoveryCard remaining={data.recoveryCodesRemaining} busy={busy} act={act} />
      <SessionsCard data={data} busy={busy} act={act} />
      <ActivityCard events={data.events} />
    </div>
  );
}
