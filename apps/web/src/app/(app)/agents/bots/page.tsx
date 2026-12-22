'use client';

import { Suspense, type JSX } from 'react';
import { BotLab } from '@/components/bots/lab.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { useSession } from '@/lib/session.tsx';

/** The Bot lab, for the platform's own account while the strategies are drafts (ADR 0044). */
export default function BotLabPage(): JSX.Element {
  const { tenant } = useSession();
  return (
    <OperatorOnly>
      <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
        {tenant ? <BotLab key={tenant.id} tenantId={tenant.id} /> : null}
      </Suspense>
    </OperatorOnly>
  );
}
