'use client';

import type { AgentsStatusResponse, BotView, ManagedWalletView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { pausedPaperBots } from '@/lib/bots.ts';
import { useAction } from './use-action.ts';

const botsText = (count: number): string =>
  count === 1 ? '1 simulated bot is paused' : `${String(count)} simulated bots are paused`;

/** One after the other: what was resumed stays so when one fails. */
async function resumeAll(tenantId: string, bots: readonly BotView[]): Promise<void> {
  for (const bot of bots) await api.resumeBot(tenantId, bot.id);
}

/**
 * The simulated bots a pause left still, with one button to start them all again. The live ones are
 * resumed from their own page, each with its passkey and a new mandate.
 */
export function PausedBots({
  tenantId,
  status,
  wallets,
  bots,
  onChanged,
}: Readonly<{
  tenantId: string;
  status: AgentsStatusResponse;
  wallets: readonly ManagedWalletView[];
  bots: readonly BotView[];
  onChanged: () => void;
}>): JSX.Element | null {
  const { busy, failure, act } = useAction();
  const { ready, held } = pausedPaperBots(bots, { agentsPaused: status.pausedAt !== null, wallets });
  if (ready.length + held === 0) return null;
  const holder = status.pausedAt === null ? 'the wallet' : 'all wallets';
  return (
    <Alert tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-40">
          {ready.length > 0 ? `${botsText(ready.length)}.` : `${botsText(held)} with ${holder}: resume that first.`}
        </p>
        {status.canManage && ready.length > 0 ? (
          <Button
            busy={busy}
            onClick={() => {
              act(() => resumeAll(tenantId, ready).finally(onChanged));
            }}
          >
            {ready.length === 1 ? 'Resume' : 'Resume all'}
          </Button>
        ) : null}
      </div>
      {failure === null ? null : <p className="mt-2 text-red-200">{failure}</p>}
    </Alert>
  );
}
