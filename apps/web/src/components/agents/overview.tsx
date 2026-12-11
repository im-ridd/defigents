'use client';

import type { AgentsStatusResponse, ManagedWalletView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Badge, Button, Card, Stat } from '@/components/ui.tsx';
import { goalCounts } from '@/lib/agents.ts';
import { SignerNotice } from './parts.tsx';

const PLATFORM: Readonly<Record<AgentsStatusResponse['signer'], { label: string; tone: 'good' | 'warn' | 'bad' }>> = {
  ready: { label: 'Running', tone: 'good' },
  paused: { label: 'Paused by the platform', tone: 'warn' },
  unavailable: { label: 'Not reachable', tone: 'bad' },
};

/** The Overview tab of Agents: the platform's state and the wallets per goal. Balances come in 1b. */
export function AgentsOverview({
  status,
  wallets,
  onWallets,
}: Readonly<{
  status: AgentsStatusResponse;
  wallets: readonly ManagedWalletView[];
  onWallets: () => void;
}>): JSX.Element {
  const active = wallets.filter((w) => w.state === 'active').length;
  const pending = wallets.length - active;
  const byGoal = goalCounts(wallets);
  const platform = PLATFORM[status.signer];
  return (
    <div className="space-y-4">
      <SignerNotice signer={status.signer} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3">
        <Stat label="Wallets" value={String(active)} hint={pending > 0 ? `${String(pending)} waiting` : 'Active'} />
        <Stat label="Bots" value="0" hint="Coming soon" />
        <div className="col-span-2 sm:col-span-1">
          <Stat
            label="Platform"
            value={<Badge tone={platform.tone}>{platform.label}</Badge>}
            hint="Signer of the keys"
          />
        </div>
      </div>
      <Card title="Wallets by goal" description="A goal decides what a wallet's bots will be allowed to do.">
        {byGoal.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-zinc-400">No active wallet yet.</p>
            <Button variant="secondary" onClick={onWallets}>
              {status.canManage ? 'Create or import one' : 'See wallets'}
            </Button>
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {byGoal.map((g) => (
              <li key={g.goal} className="flex items-center justify-between py-2 text-sm">
                <span className="text-zinc-200">{g.label}</span>
                <span className="tabular-nums text-zinc-400">{g.count}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
