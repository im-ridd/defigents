'use client';

import type { BotView } from '@defigents/api-contract';
import { useRouter } from 'next/navigation';
import { useState, type JSX } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { switchHref } from '@/lib/strategies.ts';
import { StopSheet } from './stop-sheet.tsx';

function noticeText({ retired, version, mode }: BotView, newer: number | null): string {
  const standing = retired
    ? `Version ${String(version)} of this strategy was retired. The bot goes on with it until you stop it.`
    : `This bot runs version ${String(version)} and stays on it until you stop it.`;
  if (newer === null) return standing;
  const flat = mode === 'live' ? ' A live bot starts only once this one’s position is closed.' : '';
  return `${standing} Version ${String(newer)} is available: switching stops this bot and opens a new one with the same settings for you to check.${flat}`;
}

/** A bot whose strategy's version was retired, or has a newer one: never moved on its own (ADR 0044). */
export function VersionNotice({
  tenantId,
  bot,
  lab,
  canManage,
}: Readonly<{ tenantId: string; bot: BotView; lab: boolean; canManage: boolean }>): JSX.Element | null {
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const { newerVersion } = bot;
  if (bot.status === 'stopped' || (!bot.retired && newerVersion === null)) return null;
  return (
    <Alert tone={bot.retired ? 'warning' : 'info'}>
      <p>{noticeText(bot, newerVersion)}</p>
      {newerVersion === null || !canManage ? null : (
        <Button
          variant="secondary"
          className="mt-3 px-3 py-1.5 text-xs"
          onClick={() => {
            setSwitching(true);
          }}
        >
          Switch to version {newerVersion}
        </Button>
      )}
      {switching && newerVersion !== null ? (
        <StopSheet
          bot={bot}
          next={newerVersion}
          onClose={() => {
            setSwitching(false);
          }}
          onStop={async (closePosition) => {
            await api.stopBot(tenantId, bot.id, closePosition);
            router.push(switchHref(bot, newerVersion, lab));
          }}
        />
      ) : null}
    </Alert>
  );
}
