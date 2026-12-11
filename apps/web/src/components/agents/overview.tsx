'use client';

import type { AgentsStatusResponse, ManagedWalletView, PortfolioResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Badge, Button, Card, Stat } from '@/components/ui.tsx';
import { goalCounts } from '@/lib/agents.ts';
import type { Money } from '@/lib/money.tsx';
import { SignerNotice } from './parts.tsx';
import { DayChange } from './values.tsx';

const PLATFORM: Readonly<Record<AgentsStatusResponse['signer'], { label: string; tone: 'good' | 'warn' | 'bad' }>> = {
  ready: { label: 'Running', tone: 'good' },
  paused: { label: 'Paused by the platform', tone: 'warn' },
  unavailable: { label: 'Not reachable', tone: 'bad' },
};

/**
 * The Overview tab of Agents: the value of the managed wallets (outside the total of the home), the
 * platform's state and the wallets per goal with their value.
 */
export function AgentsOverview({
  status,
  wallets,
  portfolio,
  values,
  money,
  onWallets,
}: Readonly<{
  status: AgentsStatusResponse;
  wallets: readonly ManagedWalletView[];
  /** The portfolio of the wallets of Agents; undefined while it loads. */
  portfolio: PortfolioResponse | undefined;
  /** USD per managed wallet; undefined while it loads. */
  values: ReadonlyMap<string, string> | undefined;
  money: Money;
  onWallets: () => void;
}>): JSX.Element {
  const active = wallets.filter((w) => w.state === 'active').length;
  const pending = wallets.length - active;
  const byGoal = goalCounts(wallets, values);
  const platform = PLATFORM[status.signer];
  return (
    <div className="space-y-4">
      <SignerNotice signer={status.signer} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <Stat
          label="Value"
          value={portfolio ? money.format(portfolio.totalUsd) : '…'}
          hint={portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
        />
        <Stat label="Wallets" value={String(active)} hint={pending > 0 ? `${String(pending)} waiting` : 'Active'} />
        <Stat label="Bots" value="0" hint="Coming soon" />
        <Stat label="Platform" value={<Badge tone={platform.tone}>{platform.label}</Badge>} hint="Signer of the keys" />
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
              <li key={g.goal} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1 text-zinc-200">
                  {g.label} <span className="text-zinc-500">· {g.count}</span>
                </span>
                <span className="tabular-nums text-zinc-300">
                  {g.valueUsd === null ? '…' : money.format(g.valueUsd)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
