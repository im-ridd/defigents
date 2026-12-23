'use client';

import type { JSX } from 'react';
import { Lab } from '@/components/bots/lab.tsx';
import { OperatorOnly } from '@/components/operator-only.tsx';
import { useSession } from '@/lib/session.tsx';

/** The Lab (`/agents/lab`), where the platform's own account tries things out (ADR 0044, 0045). */
export default function LabPage(): JSX.Element {
  const { tenant } = useSession();
  return <OperatorOnly>{tenant ? <Lab key={tenant.id} tenantId={tenant.id} /> : null}</OperatorOnly>;
}
