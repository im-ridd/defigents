'use client';

import type { AgentsStatusResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { ConfirmButton } from './emergency.tsx';

interface PauseProps {
  tenantId: string;
  status: AgentsStatusResponse;
  onChanged: () => Promise<void>;
}

/** Pauses every wallet (ADR 0041, 0042), or resumes them: pausing needs no passkey, resuming does. */
function PauseButton({ tenantId, status, onChanged }: Readonly<PauseProps>): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paused = status.pausedAt !== null;
  const toggle = (): void => {
    setBusy(true);
    setError(null);
    const call = (): Promise<unknown> => api.setAgentsPaused(tenantId, !paused);
    (paused ? withReauth(call) : call())
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <>
      <Button variant={paused ? 'primary' : 'secondary'} busy={busy} onClick={toggle}>
        {paused ? 'Resume all' : 'Pause all'}
      </Button>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </>
  );
}

/** Shows only while every wallet is paused, with the way out. */
export function PausedNotice(props: Readonly<PauseProps>): JSX.Element | null {
  const { pausedAt, canManage } = props.status;
  if (pausedAt === null) return null;
  return (
    <Alert tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60">
          All wallets are paused since {formatDateTime(pausedAt)}: no sends and no new positions. Cancels and closing
          orders still go through.
        </p>
        {canManage ? <PauseButton {...props} /> : null}
      </div>
    </Alert>
  );
}

/**
 * Stops every wallet at once, at the end of the Wallets tab: "Pause all" (no new risk, only cancels
 * and closing orders) and "Flatten all" (Agents 3-7b), which pauses and also closes every position at
 * the market, without a passkey.
 */
export function StopEverything(props: Readonly<PauseProps>): JSX.Element | null {
  const { tenantId, status, onChanged } = props;
  const [error, setError] = useState<string | null>(null);
  /** Wallets that Flatten all is closing. */
  const [flattened, setFlattened] = useState<number | null>(null);
  if (!status.canManage) return null;
  const flattenAll = async (): Promise<void> => {
    setError(null);
    try {
      setFlattened((await api.flattenAll(tenantId)).wallets);
      await onChanged();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  return (
    <Section
      title="Stop everything"
      hint="Pause all: no sends and no new positions. Flatten all: also cancels every order and closes every position at the market."
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <PauseButton {...props} />
          <ConfirmButton label="Flatten all" confirm="Pause and close everything?" onConfirm={flattenAll} />
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {flattened === null ? null : (
          <Alert tone="info">
            Flattening {flattened === 1 ? '1 wallet' : `${String(flattened)} wallets`}: every order is cancelled and
            every position closed at the market. Each wallet&apos;s page shows how it goes.
          </Alert>
        )}
      </div>
    </Section>
  );
}
