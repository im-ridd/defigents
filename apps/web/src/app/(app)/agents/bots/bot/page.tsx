'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, type JSX } from 'react';
import { BotPage } from '@/components/bots/bot-page.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { Alert } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

function LinkedBot(): JSX.Element | null {
  const { tenant } = useSession();
  const id = useSearchParams().get('id');
  if (!tenant) return null;
  if (id === null) return <Alert tone="info">Pick a bot in the Bot lab.</Alert>;
  return <BotPage key={id} tenantId={tenant.id} botId={id} />;
}

/** One bot of the lab (`/agents/bots/bot?id=…`). */
export default function BotRoute(): JSX.Element {
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        <LinkedBot />
      </Suspense>
    </OperatorOnly>
  );
}
