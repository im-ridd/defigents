'use client';

import type { BotView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { mandateDue } from '@/lib/bots.ts';
import { formatDate } from '@/lib/format.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { StopSheet } from './stop-sheet.tsx';
import { useAction } from './use-action.ts';

type Props = Readonly<{ tenantId: string; bot: BotView; onChanged: () => void }>;

/** Pause, resume, renew the mandate, stop: what the bot's page can do with it. */
export function BotActions({ tenantId, bot, onChanged }: Props): JSX.Element | null {
  const { busy, failure, act } = useAction(onChanged);
  const [stopping, setStopping] = useState(false);
  if (bot.status === 'stopped') return null;
  const live = bot.mode === 'live';
  const toggle = (): void => {
    const resume = () => api.resumeBot(tenantId, bot.id);
    if (bot.status === 'running') act(() => api.pauseBot(tenantId, bot.id));
    else act(live ? () => withReauth(resume) : resume);
  };
  const stop = async (closePosition: boolean): Promise<void> => {
    await api.stopBot(tenantId, bot.id, closePosition);
    setStopping(false);
    onChanged();
  };
  return (
    <div className="space-y-2 max-sm:w-full">
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button variant="secondary" className="sm:min-w-24" busy={busy} onClick={toggle}>
          {bot.status === 'running' ? 'Pause' : 'Resume'}
        </Button>
        <Button
          variant="danger"
          className="sm:min-w-24"
          disabled={busy}
          onClick={() => {
            setStopping(true);
          }}
        >
          Stop
        </Button>
        {/* Near its end the notice above asks for it. */}
        {live && mandateDue(bot) === null ? (
          <Button
            variant="ghost"
            className="col-span-2"
            busy={busy}
            onClick={() => {
              act(() => withReauth(() => api.renewBot(tenantId, bot.id)));
            }}
          >
            Renew mandate
          </Button>
        ) : null}
      </div>
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      {stopping ? (
        <StopSheet
          bot={bot}
          onClose={() => {
            setStopping(false);
          }}
          onStop={stop}
        />
      ) : null}
    </div>
  );
}

/** A live bot's mandate that ended, or ends within a week: without one it opens nothing. */
export function MandateNotice({
  tenantId,
  bot,
  canManage,
  onChanged,
}: Props & Readonly<{ canManage: boolean }>): JSX.Element | null {
  const { busy, failure, act } = useAction(onChanged);
  const due = mandateDue(bot);
  if (due === null) return null;
  const text =
    due === 'missing' || bot.mandate === null
      ? 'It has no mandate in force: it opens no position until you renew it.'
      : `The mandate ends ${formatDate(bot.mandate.expiresAt)}. Renew it, or the bot stops opening positions.`;
  return (
    <Alert tone="warning">
      <p>{text}</p>
      {canManage ? (
        <Button
          variant="secondary"
          className="mt-3 w-full sm:w-auto"
          busy={busy}
          onClick={() => {
            act(() => withReauth(() => api.renewBot(tenantId, bot.id)));
          }}
        >
          Renew with passkey
        </Button>
      ) : null}
      {failure === null ? null : <p className="mt-2 text-loss">{failure}</p>}
    </Alert>
  );
}
