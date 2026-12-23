'use client';

import type { BotView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';

/** Asks how a live bot stops: its position closed at the market, or left with its exits. */
export function stopChoice(bot: BotView): { closePosition: boolean } | null {
  if (bot.mode === 'paper') {
    return globalThis.confirm('Stop this bot for good? A paper position closes at the market price.')
      ? { closePosition: true }
      : null;
  }
  if (!globalThis.confirm('Stop this live bot for good? Its mandate is revoked.')) return null;
  return {
    closePosition: globalThis.confirm(
      'Close its position at the market now? OK closes it; Cancel leaves it open with its exits.',
    ),
  };
}

/** Pause, resume, renew the mandate, stop: what the bot's page can do with it. */
export function BotActions({
  tenantId,
  bot,
  onChanged,
}: Readonly<{ tenantId: string; bot: BotView; onChanged: () => void }>): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const act = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setFailure(null);
    action()
      .then(onChanged)
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  if (bot.status === 'stopped') return null;
  const live = bot.mode === 'live';
  const small = 'px-3 py-1.5 text-xs';
  const resume = () => api.resumeBot(tenantId, bot.id);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {bot.status === 'running' ? (
          <Button
            variant="secondary"
            className={small}
            busy={busy}
            onClick={() => {
              act(() => api.pauseBot(tenantId, bot.id));
            }}
          >
            Pause
          </Button>
        ) : (
          <Button
            variant="secondary"
            className={small}
            busy={busy}
            onClick={() => {
              act(live ? () => withReauth(resume) : resume);
            }}
          >
            Resume
          </Button>
        )}
        {live ? (
          <Button
            variant="secondary"
            className={small}
            busy={busy}
            onClick={() => {
              act(() => withReauth(() => api.renewBot(tenantId, bot.id)));
            }}
          >
            Renew mandate
          </Button>
        ) : null}
        <Button
          variant="danger"
          className={small}
          busy={busy}
          onClick={() => {
            const choice = stopChoice(bot);
            if (choice !== null) act(() => api.stopBot(tenantId, bot.id, choice.closePosition));
          }}
        >
          Stop
        </Button>
      </div>
      {failure ? <Alert tone="error">{failure}</Alert> : null}
    </div>
  );
}
