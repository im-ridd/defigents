'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { BotPage } from '@/components/bots/bot-page.tsx';
import { Alert } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

function LinkedBot(): JSX.Element | null {
  const { tenant } = useSession();
  const params = useSearchParams();
  const id = params.get('id');
  if (!tenant) return null;
  if (id === null) return <Alert tone="info">Pick a bot in the Bots tab of Agents.</Alert>;
  return <BotPage key={id} tenantId={tenant.id} botId={id} lab={params.get('from') === 'lab'} />;
}

/** One bot of the workspace (`/agents/bot?id=…`), from the Bots tab or the Bot lab (`&from=lab`). */
export default function BotRoute(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <LinkedBot />
    </Suspense>
  );
}
