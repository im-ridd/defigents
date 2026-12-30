'use client';

import type { AgentsStatusResponse, BotView, ManagedWalletView, PortfolioResponse } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { BotBadges, Result } from '@/components/bots/parts.tsx';
import { Badge, Columns, Empty, Section, Stat, TextButton } from '@/components/ui.tsx';
import { goalLabel } from '@/lib/agents.ts';
import { agentHref, avatarSeed } from '@/lib/agents-view.ts';
import { activeBots, botCount, botHref, modeTotals } from '@/lib/bots.ts';
import type { Money } from '@/lib/money.tsx';
import { openRows, openTotals, waitingRows, type OpenTotals } from '@/lib/open-perps.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { useOpenPerps } from '@/lib/use-open-perps.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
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
      bare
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
        <Stat bare label="Open PnL" value="…" />
        <Stat bare label="Free to trade" value="…" />
      </>
    );
  }
  const pnl = money.convert(String(known.pnl));
  return (
    <>
      <Stat
        bare
        label="Open PnL"
        value={known.positions === 0 ? '—' : <span className={tone(pnl)}>{signed(pnl, money, 'fine')}</span>}
        hint={known.positions === 1 ? '1 position' : `${String(known.positions)} positions`}
      />
      <Stat bare label="Free to trade" value={money.format(String(known.free))} hint="On the exchanges" />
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
            <span className="truncate font-medium text-ink">{wallet.name}</span>
            {wallet.pausedAt ? <Badge tone="warn">Paused</Badge> : null}
          </span>
          <span className="block text-xs text-sub">{[goalLabel(wallet.goal), bots].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="shrink-0 text-sm font-medium text-ink tabular-nums">{value}</span>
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
    <Section
      title="Wallets"
      hint={pending === 0 ? undefined : `${String(pending)} waiting for its words to be confirmed.`}
      actions={<TextButton onClick={onWallets}>{canManage ? 'Manage' : 'See all'}</TextButton>}
    >
      {active.length === 0 ? (
        <Empty>{canManage ? 'No active wallet yet: create one or import one.' : 'No active wallet yet.'}</Empty>
      ) : (
        <ul className="divide-y divide-line">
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
    </Section>
  );
}

/** A bot that trades real funds, in one row: its position and the rest are on its page. */
function LiveBotRow({ bot }: Readonly<{ bot: BotView }>): JSX.Element {
  const facts = [bot.params.market, PERP_VENUES[bot.venue].name, bot.position?.side ?? 'no position'];
  return (
    <li>
      <Link href={botHref(bot.id, false)} className="flex items-start gap-3 py-3 text-sm hover:opacity-80">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink">{bot.strategyName}</span>
          <span className="block text-xs text-sub">{facts.join(' · ')}</span>
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            <BotBadges bot={bot} />
          </span>
        </span>
        <span className="shrink-0 text-right">
          <Result value={bot.today} className="block font-medium" />
          <span className="text-xs text-sub">today</span>
        </span>
      </Link>
    </li>
  );
}

function LiveBots({ bots, onBots }: Readonly<{ bots: readonly BotView[]; onBots: () => void }>): JSX.Element | null {
  const live = activeBots(bots).filter((b) => b.mode === 'live');
  if (live.length === 0) return null;
  return (
    <Section title="Live bots" count={live.length} actions={<TextButton onClick={onBots}>All bots</TextButton>}>
      <ul className="divide-y divide-line">
        {live.map((bot) => (
          <LiveBotRow key={bot.id} bot={bot} />
        ))}
      </ul>
    </Section>
  );
}

/**
 * The Overview tab of Agents, where the real money is: the value of the managed wallets (outside
 * the total of the home), what is open on the exchanges, then the latest movements (the positions
 * closed among them) beside the live bots and each wallet. Pausing or closing everything is on the Wallets tab.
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
    <div className="space-y-10">
      <SignerNotice signer={status.signer} />
      <PausedNotice tenantId={tenantId} status={status} onChanged={onChanged} />
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-4">
        <Stat
          bare
          label="Value"
          value={portfolio ? money.format(withVenues(portfolio)) : '…'}
          hint={portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
        />
        <PerpTiles totals={totals} money={money} />
        <BotsTile bots={bots} onBots={onBots} />
      </div>
      <OpenPositions rows={openRows(perps)} waiting={waitingRows(perps)} totals={totals} money={money} />
      <Columns
        side={
          <>
            <LiveBots bots={bots} onBots={onBots} />
            <Wallets
              wallets={wallets}
              values={values}
              bots={allBots}
              money={money}
              canManage={status.canManage}
              onWallets={onWallets}
            />
          </>
        }
      >
        <AgentsLog
          tenantId={tenantId}
          wallets={wallets}
          portfolio={portfolio}
          closed={
            <RecentCloses tenantId={tenantId} wallets={wallets} money={money} openPositions={totals.known?.positions} />
          }
          onSettled={onChanged}
        />
      </Columns>
    </div>
  );
}
