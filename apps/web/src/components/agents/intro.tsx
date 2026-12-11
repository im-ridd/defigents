'use client';

import type { AgentsStatusResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';

const FEATURES = [
  {
    title: 'Wallets with a purpose',
    text: 'Create or import wallets for trading, airdrops, arbitrage or funding, kept apart from your own.',
  },
  {
    title: 'Bots that act for you',
    text: 'Coming next: curated strategies run on these wallets, within the limits you set.',
  },
  {
    title: 'Always yours to take back',
    text: 'Export the recovery phrase at any time and open the wallet in MetaMask or Phantom.',
  },
] as const;

/** The risk notice, version `AGENTS_NOTICE_VERSION` (ADR 0040, 0041): a new text bumps the version. */
const NOTICE = [
  {
    title: 'The platform holds the keys.',
    text: 'The keys of these wallets are stored encrypted on the DeFiGents server, so bots can sign without you. Whoever runs the server is their custodian: only put in what you trust it with.',
  },
  {
    title: 'The recovery phrase is your only backup.',
    text: 'Write it down when a wallet is created. Without it, if the server is lost, so are the funds.',
  },
  {
    title: 'This is a free beta.',
    text: 'Strategies can lose money and the software can have bugs. Use amounts you can afford to lose.',
  },
] as const;

/** First visit to Agents: what it is, the notice, and turning it on for the workspace. */
export function AgentsIntro({
  tenantId,
  status,
  onActivated,
}: Readonly<{ tenantId: string; status: AgentsStatusResponse; onActivated: () => Promise<void> }>): JSX.Element {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activate = (): void => {
    setBusy(true);
    setError(null);
    api
      .activateAgents(tenantId, status.currentNotice)
      .then(() => onActivated())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div className="space-y-4">
      <ul className="grid gap-2 sm:grid-cols-3 sm:gap-3">
        {FEATURES.map((f) => (
          <li key={f.title} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
            <p className="font-medium text-zinc-100">{f.title}</p>
            <p className="mt-1 text-sm text-zinc-400">{f.text}</p>
          </li>
        ))}
      </ul>
      <Card title="Before you start">
        <ul className="space-y-3 text-sm">
          {NOTICE.map((n) => (
            <li key={n.title}>
              <strong className="text-zinc-100">{n.title}</strong> <span className="text-zinc-400">{n.text}</span>
            </li>
          ))}
        </ul>
        {status.canManage ? (
          <div className="mt-5 space-y-3">
            <label className="flex items-start gap-2 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => {
                  setAccepted(event.target.checked);
                }}
                className="mt-0.5 size-4 accent-emerald-500"
              />
              I understand and accept these risks.
            </label>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <div className="flex justify-end">
              <Button busy={busy} disabled={!accepted} onClick={activate}>
                Turn on Agents
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-5 text-sm text-zinc-500">An owner or admin of this workspace can turn on Agents.</p>
        )}
      </Card>
    </div>
  );
}
