'use client';

import type { AgentsStatusResponse, BotView, ManagedWalletView, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { BotCard } from '@/components/bots/bot-card.tsx';
import { Result } from '@/components/bots/parts.tsx';
import { Badge, Button, Card, SectionTitle, Stat } from '@/components/ui.tsx';
import { goalLabel } from '@/lib/agents.ts';
import { agentHref, avatarSeed } from '@/lib/agents-view.ts';
import { activeBots, botCount, modeTotals } from '@/lib/bots.ts';
import type { Money } from '@/lib/money.tsx';
import { openRows, openTotals, waitingRows, type OpenTotals } from '@/lib/open-perps.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { useOpenPerps } from '@/lib/use-open-perps.ts';
import { withVenues } from '@/lib/wallet-value.ts';
import { AgentsLog } from './log.tsx';
import { AgentAvatar } from './look.tsx';
import { OpenPositions } from './open-positions.tsx';
import { SignerNotice } from './parts.tsx';
import { PausedNotice } from './pause-all.tsx';
import { RecentCloses } from './recent-closes.tsx';
import { DayChange } from './values.tsx';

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

/** The open profit on every exchange, and what is free there to open more. */
function PerpTiles({ totals, money }: Readonly<{ totals: OpenTotals; money: Money }>): JSX.Element {
  const { known } = totals;
  if (known === undefined) {
    return (
      <>
        <Stat label="Open PnL" value="…" />
        <Stat label="Free to trade" value="…" />
      </>
    );
  }
  const pnl = money.convert(String(known.pnl));
  return (
    <>
      <Stat
        label="Open PnL"
        value={known.positions === 0 ? '—' : <span className={tone(pnl)}>{signed(pnl, money, 'fine')}</span>}
        hint={known.positions === 1 ? '1 position' : `${String(known.positions)} positions`}
      />
      <Stat label="Free to trade" value={money.format(String(known.free))} hint="On the exchanges" />
    </>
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
 * the total of the home), what is open on the exchanges, the live bots, each wallet and the latest
 * movements, the positions closed among them. Pausing or closing everything is on the Wallets tab.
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
  live,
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
  /** The tab shows. */
  live: boolean;
  onBots: () => void;
  onWallets: () => void;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const perps = useOpenPerps(tenantId, wallets, live);
  const totals = openTotals(perps);
  return (
    <div className="space-y-5">
      <SignerNotice signer={status.signer} />
      <PausedNotice tenantId={tenantId} status={status} onChanged={onChanged} />
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat
          label="Value"
          value={portfolio ? money.format(withVenues(portfolio)) : '…'}
          hint={portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
        />
        <PerpTiles totals={totals} money={money} />
        <BotsTile bots={bots} onBots={onBots} />
      </div>
      <OpenPositions rows={openRows(perps)} waiting={waitingRows(perps)} totals={totals} money={money} />
      <LiveBots bots={bots} />
      <Wallets
        wallets={wallets}
        values={values}
        bots={allBots}
        money={money}
        canManage={status.canManage}
        onWallets={onWallets}
      />
      <AgentsLog
        tenantId={tenantId}
        wallets={wallets}
        portfolio={portfolio}
        closed={
          <RecentCloses tenantId={tenantId} wallets={wallets} money={money} openPositions={totals.known?.positions} />
        }
        onSettled={onChanged}
      />
    </div>
  );
}
