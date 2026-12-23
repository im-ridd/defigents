'use client';

import type { BotView } from '@defigents/api-contract';
import { useRouter } from 'next/navigation';
import { useState, type JSX } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { switchHref } from '@/lib/strategies.ts';
import { stopChoice } from './bot-actions.tsx';

function noticeText({ retired, version, mode }: BotView, newer: number | null): string {
  const standing = retired
    ? `Version ${String(version)} of this strategy was retired. The bot goes on with it until you stop it.`
    : `This bot runs version ${String(version)} and stays on it until you stop it.`;
  if (newer === null) return standing;
  const flat = mode === 'live' ? ' A live bot starts only once this one’s position is closed.' : '';
  return `${standing} Version ${String(newer)} is available: switching stops this bot and opens a new one with the same settings for you to check.${flat}`;
}

/** A bot whose strategy's version was retired, or has a newer one: never moved on its own (ADR 0044). */
export function VersionNotice({ tenantId, bot }: Readonly<{ tenantId: string; bot: BotView }>): JSX.Element | null {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { newerVersion } = bot;
  if (bot.status === 'stopped' || (!bot.retired && newerVersion === null)) return null;
  const change = (version: number): void => {
    const choice = stopChoice(bot);
    if (choice === null) return;
    setBusy(true);
    setFailure(null);
    api
      .stopBot(tenantId, bot.id, choice.closePosition)
      .then(() => {
        router.push(switchHref(bot, version));
      })
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
        setBusy(false);
      });
  };
  return (
    <Alert tone={bot.retired ? 'warning' : 'info'}>
      <p>{noticeText(bot, newerVersion)}</p>
      {newerVersion === null ? null : (
        <Button
          variant="secondary"
          className="mt-3 px-3 py-1.5 text-xs"
          busy={busy}
          onClick={() => {
            change(newerVersion);
          }}
        >
          Switch to version {newerVersion}
        </Button>
      )}
      {failure ? <p className="mt-2 text-red-200">{failure}</p> : null}
    </Alert>
  );
}
