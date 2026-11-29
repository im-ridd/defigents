'use client';

import Link from 'next/link';
import type { JSX } from 'react';
import { Alert, Card } from '@/components/ui.tsx';
import { useSession } from '@/lib/session.tsx';

export default function OverviewPage(): JSX.Element {
  const { me, tenant } = useSession();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ciao {me.user.displayName}</h1>
        <p className="mt-1 text-sm text-zinc-400">Workspace: {tenant?.name ?? '—'}</p>
      </div>
      {me.session.method === 'recovery' ? (
        <Alert tone="warning">
          Sei entrato con un codice di recupero.{' '}
          <Link href="/security" className="underline">
            Aggiungi subito una nuova passkey
          </Link>
          .
        </Alert>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Portfolio" description="Saldi multi-chain, posizioni DeFi e storico: arrivano nella Fase 1.">
          <p className="text-sm text-zinc-500">Nessun wallet collegato.</p>
        </Card>
        <Card title="Sicurezza" description="Passkey, codici di recupero e sessioni attive.">
          <Link href="/security" className="text-sm text-emerald-400 hover:underline">
            Gestisci la sicurezza →
          </Link>
        </Card>
      </div>
    </div>
  );
}
