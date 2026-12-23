'use client';

import type { AgentsStatusResponse, BotView, ManagedWalletView, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { BotCard } from '@/components/bots/bot-card.tsx';
import { Result } from '@/components/bots/parts.tsx';
import { Alert, Badge, Button, Card, SectionTitle, Stat } from '@/components/ui.tsx';
import { goalLabel } from '@/lib/agents.ts';
import { agentHref, avatarSeed } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { activeBots, botCount, modeTotals } from '@/lib/bots.ts';
import { formatDateTime } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { withVenues } from '@/lib/wallet-value.ts';
import { ConfirmButton } from './emergency.tsx';
import { AgentsLog } from './log.tsx';
import { AgentAvatar } from './look.tsx';
import { SignerNotice } from './parts.tsx';
import { DayChange } from './values.tsx';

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
function BotsTile({ bots, onBots }: Readonly<{ bots: readonly BotView[]; onBots: () => void }>): JSX.Element {
  const live = modeTotals(bots, 'live');
  return (
    <Stat
      label="Live bots, today"
      value={live.bots === 0 ? '—' : <Result value={String(live.today)} />}
      hint={botCount(bots) || 'No live bot'}
      onClick={onBots}
    />
  );
}

function WalletRow({
  wallet,
  value,
  bots,
}: Readonly<{ wallet: ManagedWalletView; value: string; bots: string }>): JSX.Element {
  return (
    <li>
      <Link href={agentHref(wallet.id)} className="flex items-center gap-3 py-3 hover:opacity-80">
        <AgentAvatar seed={avatarSeed(wallet)} name={wallet.name} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium text-zinc-100">{wallet.name}</span>
            {wallet.pausedAt ? <Badge tone="warn">Paused</Badge> : null}
          </span>
          <span className="block text-xs text-zinc-500">
            {[goalLabel(wallet.goal), bots].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="shrink-0 font-semibold text-zinc-100 tabular-nums">{value}</span>
      </Link>
    </li>
  );
}

function Wallets({
  wallets,
  values,
  bots,
  money,
  canManage,
  onWallets,
}: Readonly<{
  wallets: readonly ManagedWalletView[];
  values: ReadonlyMap<string, string> | undefined;
  /** Every bot of the workspace, the operator's trials included. */
  bots: readonly BotView[];
  money: Money;
  canManage: boolean;
  onWallets: () => void;
}>): JSX.Element {
  const active = wallets.filter((w) => w.state === 'active');
  const pending = wallets.length - active.length;
  const valueOf = (id: string): string => (values === undefined ? '…' : money.format(values.get(id) ?? '0'));
  return (
    <Card
      title="Wallets"
      description={pending === 0 ? undefined : `${String(pending)} waiting for its words to be confirmed.`}
      actions={
        <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={onWallets}>
          {canManage ? 'Manage' : 'See all'}
        </Button>
      }
    >
      {active.length === 0 ? (
        <p className="text-sm text-zinc-400">
          {canManage ? 'No active wallet yet: create one or import one.' : 'No active wallet yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {active.map((wallet) => (
            <WalletRow
              key={wallet.id}
              wallet={wallet}
              value={valueOf(wallet.id)}
              bots={botCount(activeBots(bots, wallet.id))}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

function LiveBots({ bots }: Readonly<{ bots: readonly BotView[] }>): JSX.Element | null {
  const live = activeBots(bots).filter((b) => b.mode === 'live');
  if (live.length === 0) return null;
  return (
    <section>
      <SectionTitle title="Live bots" count={live.length} />
      <div className="grid gap-3 sm:grid-cols-2">
        {live.map((bot) => (
          <BotCard key={bot.id} bot={bot} lab={false} />
        ))}
      </div>
    </section>
  );
}

/**
 * The Overview tab of Agents, where the real money is: the value of the managed wallets (outside
 * the total of the home), each wallet, the live bots and the latest movements, with "Pause all".
 */
export function AgentsOverview({
  tenantId,
  status,
  wallets,
  portfolio,
  values,
  money,
  bots,
  allBots,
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
  /** Those of the Bots tab, without the operator's trials. */
  bots: readonly BotView[];
  allBots: readonly BotView[];
  onBots: () => void;
  onWallets: () => void;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  return (
    <div className="space-y-5">
      <SignerNotice signer={status.signer} />
      <PauseAll tenantId={tenantId} status={status} onChanged={onChanged} />
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <Stat
          label="Value"
          value={portfolio ? money.format(withVenues(portfolio)) : '…'}
          hint={portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
        />
        <BotsTile bots={bots} onBots={onBots} />
      </div>
      <Wallets
        wallets={wallets}
        values={values}
        bots={allBots}
        money={money}
        canManage={status.canManage}
        onWallets={onWallets}
      />
      <LiveBots bots={bots} />
      <AgentsLog tenantId={tenantId} wallets={wallets} portfolio={portfolio} onSettled={onChanged} />
    </div>
  );
}
