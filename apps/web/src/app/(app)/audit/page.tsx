'use client';

import type { AuditEntry, AuditResponse } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Alert, Badge, Button, Card } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { eventLabel, formatDateTime } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { useApiData } from '@/lib/use-api-data.ts';

const PAGE_SIZE = 50;

function ChainBadge({ chain }: Readonly<{ chain: AuditResponse['chain'] }>): JSX.Element {
  if (chain.intact) return <Badge tone="good">Catena verificata: nessuna manomissione</Badge>;
  return <Badge tone="bad">Catena alterata dalla voce n. {chain.brokenAt ?? '?'}</Badge>;
}

function AuditTable({ entries }: Readonly<{ entries: AuditEntry[] }>): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-zinc-500">
          <tr>
            <th className="py-2 pr-4">N.</th>
            <th className="py-2 pr-4">Quando</th>
            <th className="py-2 pr-4">Azione</th>
            <th className="py-2 pr-4">Oggetto</th>
            <th className="py-2">Impronta</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {entries.map((entry) => (
            <tr key={entry.seq}>
              <td className="py-2 pr-4 tabular-nums text-zinc-500">{entry.seq}</td>
              <td className="py-2 pr-4 whitespace-nowrap">{formatDateTime(entry.createdAt)}</td>
              <td className="py-2 pr-4">{eventLabel(entry.action)}</td>
              <td className="py-2 pr-4 font-mono text-xs text-zinc-400">{entry.target ?? '—'}</td>
              <td className="py-2 font-mono text-xs text-zinc-500" title={entry.hash}>
                {entry.hash.slice(0, 12)}…
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AuditPage(): JSX.Element {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const fetchFirstPage = useCallback(() => (tenantId ? api.audit(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const { data, error } = useApiData(fetchFirstPage);
  const [older, setOlder] = useState<AuditEntry[]>([]);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exhausted, setExhausted] = useState(false);

  const entries = [...(data?.entries ?? []), ...older];
  const more = !exhausted && entries.length > 0 && entries.length % PAGE_SIZE === 0;

  const loadOlder = (): void => {
    const before = entries.at(-1)?.seq;
    if (!tenantId || before === undefined) return;
    setLoading(true);
    api
      .audit(tenantId, before)
      .then((page) => {
        setOlder((current) => [...current, ...page.entries]);
        setExhausted(page.entries.length < PAGE_SIZE);
      })
      .catch((failure: unknown) => {
        setOlderError(errorMessage(failure));
      })
      .finally(() => {
        setLoading(false);
      });
  };

  const shownError = error === undefined ? olderError : errorMessage(error);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Registro attività</h1>
        {data ? <ChainBadge chain={data.chain} /> : null}
      </div>
      <p className="text-sm text-zinc-400">
        Ogni operazione importante del workspace è registrata in modo permanente. Ogni voce contiene l&apos;impronta
        della precedente: una modifica o una cancellazione verrebbe segnalata qui sopra.
      </p>
      {shownError ? <Alert tone="error">{shownError}</Alert> : null}
      <Card>
        <AuditTable entries={entries} />
        {more ? (
          <Button variant="secondary" className="mt-4" busy={loading} onClick={loadOlder}>
            Carica voci precedenti
          </Button>
        ) : null}
      </Card>
    </div>
  );
}
