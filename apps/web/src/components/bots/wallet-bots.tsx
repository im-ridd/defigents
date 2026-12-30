'use client';

import type { AgentsStatusResponse, BotView, ManagedWalletView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { Alert, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { activeBots, botHref, onTrial } from '@/lib/bots.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { PausedBots } from './paused-bots.tsx';
import { BotBadges, Result, resultPercent } from './parts.tsx';

const POLL_MS = 30_000;

function BotRow({ bot, lab }: Readonly<{ bot: BotView; lab: boolean }>): JSX.Element {
  return (
    <li>
      <Link href={botHref(bot.id, lab)} className="flex items-center justify-between gap-3 py-3 hover:opacity-80">
        <span className="min-w-0">
          <span className="block truncate font-medium text-ink">
            {bot.strategyName} · {bot.params.market}
          </span>
          <span className="mt-1 flex flex-wrap gap-1.5">
            <BotBadges bot={bot} />
          </span>
        </span>
        <span className="shrink-0 text-right">
          <Result value={bot.result} className="block font-medium" />
          <span className="text-xs text-mute tabular-nums">{resultPercent(bot) || 'so far'}</span>
        </span>
      </Link>
    </li>
  );
}

/** What the bots do to the wallet: a live one takes it over, the simulated ones never touch it. */
function note(bots: readonly BotView[]): string {
  return bots.some((b) => b.mode === 'live')
    ? 'A live bot trades with this wallet’s funds. You can open positions by hand once it is stopped.'
    : 'Simulated: they do not touch this wallet’s funds.';
}

/** The bots that use a managed wallet, on its page; nothing while there are none. */
export function WalletBots({
  tenantId,
  wallet,
  status,
  className,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  className?: string;
}>): JSX.Element | null {
  const { me } = useSession();
  const load = useCallback(() => api.bots(tenantId), [tenantId]);
  const { data, error, reload } = useApiData(load, cacheKey('bots', tenantId));
  usePoll(reload, POLL_MS, true);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  const bots = activeBots(data?.bots ?? [], wallet.id);
  if (data === undefined || bots.length === 0) return null;
  return (
    <Section title="Bots" hint={note(bots)} {...(className !== undefined && { className })}>
      <PausedBots
        tenantId={tenantId}
        status={status}
        wallets={[wallet]}
        bots={bots}
        onChanged={() => {
          reload().catch(() => undefined);
        }}
      />
      <ul className="divide-y divide-line">
        {bots.map((bot) => (
          <BotRow key={bot.id} bot={bot} lab={me.operator && onTrial(bot, data.strategies)} />
        ))}
      </ul>
    </Section>
  );
}
