'use client';

import type { JSX } from 'react';
import { TelegramAlertsCard } from '@/components/telegram-alerts.tsx';
import { Alert, Page } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';
import { useKeyedAction } from '@/lib/use-keyed-action.ts';

/** Alerts on Telegram (`/alerts`, ADR 0043): the account's chat and what it receives. */
export default function AlertsPage(): JSX.Element {
  const { me, refresh } = useSession();
  const { busy, error, act } = useKeyedAction(refresh);
  return (
    <Page title="Telegram alerts" description="A message when something happens to your managed wallets and bots.">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <TelegramAlertsCard operator={me.operator} busy={busy} act={act} />
    </Page>
  );
}
