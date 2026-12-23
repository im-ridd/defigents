'use client';

import type { AgentsStatusResponse, BotsResponse, ManagedWalletView, PortfolioResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, Button, Card, Stat } from '@/components/ui.tsx';
import { Result } from '@/components/bots/parts.tsx';
import { goalCounts } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { modeTotals } from '@/lib/bots.ts';
import { formatDateTime } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { withVenues } from '@/lib/wallet-value.ts';
import { ConfirmButton } from './emergency.tsx';
import { SignerNotice } from './parts.tsx';
import { DayChange } from './values.tsx';

const PLATFORM: Readonly<Record<AgentsStatusResponse['signer'], { label: string; tone: 'good' | 'warn' | 'bad' }>> = {
  ready: { label: 'Running', tone: 'good' },
  paused: { label: 'Paused by the platform', tone: 'warn' },
  unavailable: { label: 'Not reachable', tone: 'bad' },
};

/**
 * "Pause all" (ADR 0041, 0042): no new risk for the workspace's wallets, only cancels and closing
 * orders. Pausing needs no passkey, resuming does. "Flatten all" (Agents 3-7b) pauses and also closes
 * every position at the market, without a passkey.
 */
function PauseAll({
  tenantId,
  status,
  onChanged,
}: Readonly<{ tenantId: string; status: AgentsStatusResponse; onChanged: () => Promise<void> }>): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Wallets that Flatten all is closing. */
  const [flattened, setFlattened] = useState<number | null>(null);
  const paused = status.pausedAt !== null;
  if (!status.canManage && !paused) return null;
  const toggle = (): void => {
    setBusy(true);
    setError(null);
    const call = (): Promise<unknown> => api.setAgentsPaused(tenantId, !paused);
    (paused ? withReauth(call) : call())
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const flattenAll = async (): Promise<void> => {
    setError(null);
    try {
      setFlattened((await api.flattenAll(tenantId)).wallets);
      await onChanged();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  return (
    <div className="space-y-2">
      {paused ? (
        <Alert tone="warning">
          All wallets are paused since {formatDateTime(status.pausedAt)}: no sends and no new positions. Cancels and
          closing orders still go through.
        </Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {status.canManage ? (
        <div className="flex flex-wrap justify-end gap-2">
          <ConfirmButton
            label="Flatten all"
            confirm="Pause and close everything?"
            onConfirm={flattenAll}
            title="Pauses Agents, cancels every order and closes every position at the market"
          />
          <Button variant={paused ? 'primary' : 'secondary'} busy={busy} onClick={toggle}>
            {paused ? 'Resume all' : 'Pause all'}
          </Button>
        </div>
      ) : null}
      {flattened === null ? null : (
        <Alert tone="info">
          Flattening {flattened === 1 ? '1 wallet' : `${String(flattened)} wallets`}: every order is cancelled and every
          position closed at the market. Each wallet's page shows how it goes.
        </Alert>
      )}
    </div>
  );
}

/** The day of the bots that trade real funds; the paper ones are only counted. Opens the Bots tab. */
function BotsTile({ data, onBots }: Readonly<{ data: BotsResponse | undefined; onBots: () => void }>): JSX.Element {
  const live = modeTotals(data?.bots ?? [], 'live');
  const paper = modeTotals(data?.bots ?? [], 'paper');
  const none = live.active + paper.active === 0;
  return (
    <Stat
      label="Live bots, today"
      value={live.bots === 0 ? '—' : <Result value={String(live.today)} />}
      hint={none ? 'No active bot' : `${String(live.active)} live · ${String(paper.active)} paper`}
      onClick={onBots}
    />
  );
}

/**
 * The Overview tab of Agents: the value of the managed wallets (outside the total of the home), the
 * platform's state and the wallets per goal with their value.
 */
export function AgentsOverview({
  tenantId,
  status,
  wallets,
  portfolio,
  values,
  money,
  bots,
  onBots,
  onWallets,
  onChanged,
}: Readonly<{
  tenantId: string;
  status: AgentsStatusResponse;
  wallets: readonly ManagedWalletView[];
  /** The portfolio of the wallets of Agents; undefined while it loads. */
  portfolio: PortfolioResponse | undefined;
  /** USD per managed wallet; undefined while it loads. */
  values: ReadonlyMap<string, string> | undefined;
  money: Money;
  /** Undefined while they load. */
  bots: BotsResponse | undefined;
  onBots: () => void;
  onWallets: () => void;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const active = wallets.filter((w) => w.state === 'active').length;
  const pending = wallets.length - active;
  const byGoal = goalCounts(wallets, values);
  const platform = PLATFORM[status.signer];
  return (
    <div className="space-y-4">
      <SignerNotice signer={status.signer} />
      <PauseAll tenantId={tenantId} status={status} onChanged={onChanged} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <Stat
          label="Value"
          value={portfolio ? money.format(withVenues(portfolio)) : '…'}
          hint={portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
        />
        <Stat label="Wallets" value={String(active)} hint={pending > 0 ? `${String(pending)} waiting` : 'Active'} />
        <BotsTile data={bots} onBots={onBots} />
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
