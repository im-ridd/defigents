'use client';

import type {
  ActivityItem,
  AgentsStatusResponse,
  HistoryResponse,
  ManagedWalletView,
  MeasuresView,
  PortfolioResponse,
  WalletSummary,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { ActivityList } from '@/components/activity-list.tsx';
import { BIG_FIGURE, Figure } from '@/components/figure.tsx';
import { Change, RangePicker, UNDER_CHART, useRangePreference } from '@/components/range-picker.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { KeptSection, SwipeTabs, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Badge, Button, cn, Columns, Empty, Section as PageSection, WorkArea } from '@/components/ui.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { goalLabel } from '@/lib/agents.ts';
import { avatarSeed, heldNetworks } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDate, formatDateTime, shortAddress } from '@/lib/format.ts';
import { CURRENCY_NAMES, useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useWalletSection, WALLET_SECTIONS, type WalletSection as Section } from '@/lib/perp-choice.ts';
import { inCurrency, signed, tone } from '@/lib/pnl.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { arrivalLines } from '@/lib/live-wallet.ts';
import { useArrivals, useLiveWallet, type LiveState } from '@/lib/use-live-wallet.ts';
import { useReloadSoon } from '@/lib/use-poll.ts';
import { useVenueMoves } from '@/lib/use-venue-moves.ts';
import type { StatusLine } from '@/lib/venue-progress.ts';
import { walletTotal } from '@/lib/wallet-value.ts';
import { WalletBots } from '@/components/bots/wallet-bots.tsx';
import { AgentsLog } from './log.tsx';
import { ActionButton, AgentAvatar, ChainChip, ChainDot, MoreIcon, ReceiveIcon, SendIcon, SwapIcon } from './look.tsx';
import { LiveBadge } from './live.tsx';
import { AddressLine, SignerNotice } from './parts.tsx';
import { ReceiveSheet } from './receive.tsx';
import { SendSheet } from './send.tsx';
import { StatusLines } from './status-lines.tsx';
import { SwapSheet } from './swap.tsx';
import { SwapsList } from './swaps-list.tsx';
import { DayChange } from './values.tsx';
import { PerpAccounts, useWalletPerps, type WalletPerps } from './wallet-perps.tsx';
import { DeleteWallet, EditWallet, ExportWallet } from './wallet-sheets.tsx';

type Tab = 'holdings' | 'activity' | 'sends' | 'swaps';
const TAB_KEYS: readonly Tab[] = ['holdings', 'activity', 'sends', 'swaps'];
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'holdings', label: 'Holdings' },
  { value: 'activity', label: 'Activity' },
  { value: 'sends', label: 'Sends' },
  { value: 'swaps', label: 'Swaps' },
];

type Open = 'none' | 'send' | 'swap' | 'receive' | 'manage' | 'edit' | 'export' | 'delete';

const NO_POINTS: HistoryResponse['points'] = [];
const ACTIVITY_PAGE = 25;
/**
 * After a send, a swap or a receive the worker reads the wallet again: its balances land a few
 * seconds later, so the page reloads now and twice more.
 */
const AFTER_CHANGE_MS = [15_000, 45_000] as const;

/** The profit of the wallet: what is held over its cost, plus what was sold; nothing until it is known. */
function profitOf(pnl: Readonly<{ unrealized: MeasuresView; realized: MeasuresView }>, money: Money): number | null {
  const held = inCurrency(pnl.unrealized, money);
  const sold = inCurrency(pnl.realized, money);
  return held === null || sold === null ? null : held + sold;
}

/**
 * The wallet's profit: on chain, plus the perp accounts' once read (3-10f); perp accounts that
 * cannot be read leave the profit on chain.
 */
function walletProfit(
  spot: number | null | undefined,
  perpUsd: number | null | undefined,
  money: Money,
): number | null | undefined {
  if (spot === undefined || perpUsd === undefined) return undefined;
  if (spot === null || perpUsd === null) return spot;
  return spot + money.convert(String(perpUsd));
}

/** One of the wallet's two sides in the hero: tapping it shows its section. */
function AccountTile({
  label,
  value,
  note,
  pnl,
  selected,
  money,
  onPick,
}: Readonly<{
  label: string;
  value: string | null;
  note: string;
  pnl: number | null;
  selected: boolean;
  money: Money;
  onPick: () => void;
}>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPick}
      className={cn(
        'min-w-0 rounded-xl border px-4 py-3 text-left transition',
        selected
          ? 'border-accent bg-panel ring-1 ring-accent'
          : 'border-line hover:border-edge hover:bg-panel nav:bg-panel nav:hover:bg-raised',
      )}
    >
      <span className={cn('block truncate text-sm', selected ? 'text-ink' : 'text-sub')}>{label}</span>
      <span className="mt-0.5 block truncate text-xl font-medium text-ink tabular-nums">
        {value === null ? '…' : money.format(value)}
      </span>
      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-sub">
        <span className="truncate">{note}</span>
        {pnl === null ? null : (
          <span className={cn('shrink-0 tabular-nums', tone(pnl))}>{signed(pnl, money, 'fine')}</span>
        )}
      </span>
    </button>
  );
}

/** The two sides of the wallet next to each other, Spot and Perp: the one picked is the section shown under them. */
function AccountTiles({
  portfolio,
  perps,
  section,
  money,
  onPick,
}: Readonly<{
  portfolio: PortfolioResponse | undefined;
  perps: WalletPerps;
  section: Section;
  money: Money;
  onPick: (section: Section) => void;
}>): JSX.Element {
  const networks = portfolio ? heldNetworks(portfolio).length : 0;
  const { value, text, pnl } = perps.summary;
  const only = perps.accounts.length === 1 ? perps.accounts[0] : undefined;
  return (
    <div className="grid w-full grid-cols-2 gap-3 @2xl:w-104 @5xl:w-120">
      <AccountTile
        label="Spot"
        value={portfolio?.totalUsd ?? null}
        note={networks === 1 ? 'On 1 network' : `On ${String(networks)} networks`}
        pnl={null}
        selected={section === 'spot'}
        money={money}
        onPick={() => {
          onPick('spot');
        }}
      />
      <AccountTile
        label={only ? `Perp · ${only.venue.name}` : 'Perp'}
        value={typeof value === 'number' ? String(value) : null}
        note={text}
        pnl={pnl}
        selected={section === 'perp'}
        money={money}
        onPick={() => {
          onPick('perp');
        }}
      />
    </div>
  );
}

/** ⋯ at the hero's top right: the wallet's own actions, for spot and perp alike. */
function MenuButton({ onOpen }: Readonly<{ onOpen: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-label="Wallet actions"
      title="Pause, edit, export, delete"
      onClick={onOpen}
      className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-raised text-ink transition hover:bg-edge"
    >
      <MoreIcon />
    </button>
  );
}

/** Who it is, across the page: name, goal, state, and the wallet's menu (pause, edit, export, delete; 3-10h). */
function WalletHeader({
  wallet,
  live,
  onMenu,
}: Readonly<{
  wallet: ManagedWalletView;
  live: LiveState;
  /** Opens the wallet's menu; absent for members who cannot manage it. */
  onMenu: (() => void) | undefined;
}>): JSX.Element {
  return (
    <header className="flex items-center gap-3">
      <AgentAvatar seed={avatarSeed(wallet)} name={wallet.name} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="max-w-full truncate text-xl font-semibold tracking-tight text-ink">{wallet.name}</h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge>{goalLabel(wallet.goal)}</Badge>
          {wallet.origin === 'imported' ? <Badge>Imported</Badge> : null}
          {wallet.pausedAt ? <Badge tone="warn">Paused</Badge> : <Badge tone="good">Running</Badge>}
          <LiveBadge state={live} />
        </div>
      </div>
      {onMenu ? <MenuButton onOpen={onMenu} /> : null}
    </header>
  );
}

/**
 * The wallet's whole value (on chain and on the perp accounts), the day's change and the profit;
 * beside them, or under them where there is no room, its two sides, which pick the section.
 */
function Worth({
  portfolio,
  total,
  profit,
  money,
  tiles,
}: Readonly<{
  portfolio: PortfolioResponse | undefined;
  /** In dollars: on chain plus the perp accounts; null while any is read. */
  total: string | null;
  profit: number | null | undefined;
  money: Money;
  /** The tiles of its two sides, for a wallet with a perp account. */
  tiles: ReactNode;
}>): JSX.Element {
  const networks = portfolio && tiles === null ? heldNetworks(portfolio) : [];
  return (
    <div className="@container space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5">
        <div>
          <button
            type="button"
            onClick={money.cycle}
            title={`Show in ${CURRENCY_NAMES[money.next]}`}
            className={cn('block rounded-lg text-left text-ink hover:text-accent', BIG_FIGURE)}
          >
            {total === null ? '…' : <Figure amount={money.convert(total)} money={money} />}
          </button>
          <div className="mt-2 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
            {profit === undefined ? null : (
              <span className={cn('tabular-nums', tone(profit))}>
                {signed(profit, money, 'fine')}
                <span className="ml-1 text-mute">profit</span>
              </span>
            )}
          </div>
        </div>
        {tiles}
      </div>
      {networks.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {networks.map((c) => (
            <ChainChip key={c.chainId} chainId={c.chainId} name={c.name} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The value of the wallet over time, in the currency shown. */
function ValueOverTime({
  tenantId,
  walletId,
  money,
}: Readonly<{ tenantId: string; walletId: string; money: Money }>): JSX.Element {
  const [range, setRange] = useRangePreference('portfolio');
  const load = useCallback(
    () => api.history(tenantId, { managedWalletId: walletId, range }),
    [tenantId, walletId, range],
  );
  const history = useApiData(load, cacheKey('history', tenantId, `managed:${walletId}`, range));
  const points: ChartPoint[] = (history.data?.points ?? NO_POINTS).map((p) => ({
    ts: p.ts,
    value: String(money.convert(p.totalUsd, p.rates)),
  }));
  return (
    <PageSection
      title="Value"
      actions={
        <Change
          points={points}
          range={range}
          format={(amount) => money.formatAmount(amount, 'fine')}
          unit={CURRENCY_NAMES[money.currency]}
        />
      }
    >
      {history.error === undefined ? (
        <div className="-mx-4 nav:mx-0">
          <ValueChart points={points} busy={history.data?.range !== range} format={money.formatAmount} />
        </div>
      ) : (
        <p className="py-6 text-sm text-mute">{errorMessage(history.error)}</p>
      )}
      <RangePicker value={range} onChange={setRange} className={UNDER_CHART} />
    </PageSection>
  );
}

/** What the wallet holds, network by network, the largest first. */
function Holdings({ portfolio, money }: Readonly<{ portfolio: PortfolioResponse | undefined; money: Money }>) {
  if (!portfolio) return <Empty>Loading…</Empty>;
  if (portfolio.assets.length === 0) {
    return <Empty>Nothing yet: use Receive to fund this wallet.</Empty>;
  }
  const chains = new Map(portfolio.byChain.map((c) => [c.chainId, c.name]));
  return (
    <ul className="divide-y divide-line">
      {portfolio.assets.map((a) => {
        const chain = chains.get(a.chainId) ?? a.chainId;
        const contract = a.assetId.includes('/slip44:') ? null : (a.assetId.split(':').at(-1) ?? null);
        return (
          <li key={a.assetId} className="flex items-center gap-3 py-3">
            <span className="relative">
              <TokenLogo url={a.logoUrl} symbol={a.symbol} load={!a.spam} />
              <span className="absolute -right-1 -bottom-1">
                <ChainDot chainId={a.chainId} name={chain} />
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{a.symbol ?? a.name ?? 'Unknown'}</span>
              <span className="block truncate text-xs text-sub">
                {chain}
                {contract === null ? '' : ` · ${shortAddress(contract)}`}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-sm font-medium text-ink tabular-nums">{money.format(a.valueUsd)}</span>
              <span className="block text-xs text-sub tabular-nums">
                {formatAmount(a.amount)} {a.symbol ?? ''}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Its transactions on chain, receives included, newest first; older pages on demand. */
function Activity({ tenantId, walletId }: Readonly<{ tenantId: string; walletId: string }>): JSX.Element {
  const load = useCallback(
    () => api.activity(tenantId, { managedWalletId: walletId, limit: ACTIVITY_PAGE }),
    [tenantId, walletId],
  );
  const first = useApiData(load, cacheKey('activity-agent', tenantId, walletId));
  const [older, setOlder] = useState<{ items: ActivityItem[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (first.error !== undefined) return <Alert tone="error">{errorMessage(first.error)}</Alert>;
  if (!first.data) return <Empty>Loading…</Empty>;
  const items = [...first.data.items, ...(older?.items ?? [])];
  const next = older === null ? first.data.next : older.next;
  const more = (): void => {
    if (next === null) return;
    setBusy(true);
    setError(null);
    api
      .activity(tenantId, { managedWalletId: walletId, limit: ACTIVITY_PAGE, before: next })
      .then((page) => {
        setOlder((now) => ({ items: [...(now?.items ?? []), ...page.items], next: page.next }));
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div className="space-y-3">
      <ActivityList items={items} showWallet={false} />
      {first.data.syncing ? <p className="text-xs text-mute">Older transactions are still being read.</p> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {next === null ? null : (
        <div className="flex justify-center">
          <Button variant="ghost" busy={busy} onClick={more}>
            Load older
          </Button>
        </div>
      )}
    </div>
  );
}

/** Pause, edit, export, delete: the wallet's own actions, behind the hero's menu, away from the buttons. */
function ManageSheet({
  wallet,
  status,
  onPick,
  onTogglePause,
  onClose,
}: Readonly<{
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  onPick: (open: Open) => void;
  onTogglePause: () => void;
  onClose: () => void;
}>): JSX.Element {
  const ready = status.signer === 'ready';
  const row =
    'flex w-full items-center justify-between rounded-xl border border-line bg-raised px-4 py-3 text-left text-sm transition hover:border-edge disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <Sheet open onClose={onClose} title={wallet.name}>
      <div className="space-y-2">
        <button type="button" className={row} onClick={onTogglePause}>
          <span className="text-ink">{wallet.pausedAt ? 'Resume' : 'Pause'}</span>
          <span className="text-xs text-mute">
            {wallet.pausedAt ? 'Needs your passkey' : 'No sends or new positions while paused'}
          </span>
        </button>
        <button
          type="button"
          className={row}
          onClick={() => {
            onPick('edit');
          }}
        >
          <span className="text-ink">Edit</span>
          <span className="text-xs text-mute">Name and goal</span>
        </button>
        <button
          type="button"
          className={row}
          disabled={!ready}
          onClick={() => {
            onPick('export');
          }}
        >
          <span className="text-ink">Export</span>
          <span className="text-xs text-mute">Its phrase or key</span>
        </button>
        <button
          type="button"
          className={row}
          onClick={() => {
            onPick('delete');
          }}
        >
          <span className="text-loss">Delete</span>
          <span className="text-xs text-mute">Export it first</span>
        </button>
        <div className="space-y-1 pt-2">
          {wallet.evmAddress ? <AddressLine label="EVM" address={wallet.evmAddress} /> : null}
          {wallet.solanaAddress ? <AddressLine label="Solana" address={wallet.solanaAddress} /> : null}
          {wallet.archAddress ? <AddressLine label="Arch" address={wallet.archAddress} /> : null}
          <p className="pt-1 text-xs text-mute">
            {wallet.origin === 'imported' ? 'Imported' : 'Created'} {formatDate(wallet.createdAt)}
            {wallet.lastExportedAt ? ` · exported ${formatDate(wallet.lastExportedAt)}` : ''}
          </p>
        </div>
      </div>
    </Sheet>
  );
}

/** Why Send or Swap is off, or nothing when it can be used. */
function actionBlock(
  wallet: ManagedWalletView,
  status: AgentsStatusResponse,
  verb: 'send' | 'swap',
): string | undefined {
  if (!status.canManage) return `Only owners and admins can ${verb}`;
  if (status.signer !== 'ready') return 'The signer is not ready';
  if (status.pausedAt !== null || wallet.pausedAt !== null) return `Paused: resume it to ${verb}`;
  return undefined;
}

function OpenSheets({
  open,
  tenantId,
  wallet,
  wallets,
  readWallets,
  status,
  live,
  arrivals,
  setOpen,
  onChanged,
  onSent,
  onDeleted,
  onTogglePause,
  onReceived,
}: Readonly<{
  open: Open;
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  readWallets: readonly WalletSummary[];
  status: AgentsStatusResponse;
  live: LiveState;
  /** What came in while the page is open. */
  arrivals: readonly StatusLine[];
  setOpen: (open: Open) => void;
  onChanged: () => Promise<void>;
  onSent: (tab: Tab) => void;
  onDeleted: () => Promise<void>;
  onTogglePause: () => void;
  /** The Receive sheet closed: something may be on its way in. */
  onReceived: () => void;
}>): JSX.Element | null {
  const close = (): void => {
    setOpen('none');
  };
  switch (open) {
    case 'send':
      return (
        <SendSheet
          tenantId={tenantId}
          wallet={wallet}
          wallets={wallets}
          readWallets={readWallets}
          onClose={close}
          onSent={() => {
            close();
            onSent('sends');
          }}
        />
      );
    case 'swap':
      return (
        <SwapSheet
          tenantId={tenantId}
          wallet={wallet}
          readWallets={readWallets}
          onClose={close}
          onPlaced={() => {
            close();
            onSent('swaps');
          }}
        />
      );
    case 'receive':
      return (
        <ReceiveSheet
          wallet={wallet}
          live={live}
          arrivals={arrivals}
          onClose={() => {
            close();
            onReceived();
          }}
        />
      );
    case 'manage':
      return (
        <ManageSheet
          wallet={wallet}
          status={status}
          onPick={setOpen}
          onTogglePause={() => {
            close();
            onTogglePause();
          }}
          onClose={close}
        />
      );
    case 'edit':
      return <EditWallet tenantId={tenantId} wallet={wallet} onClose={close} onChanged={onChanged} />;
    case 'export':
      return <ExportWallet tenantId={tenantId} wallet={wallet} onClose={close} onChanged={onChanged} />;
    case 'delete':
      return <DeleteWallet tenantId={tenantId} wallet={wallet} onClose={close} onChanged={onDeleted} />;
    case 'none':
      return null;
  }
}

/** The networks the wallet holds something on, by their marks. */
function NetworkDots({ portfolio }: Readonly<{ portfolio: PortfolioResponse | undefined }>): JSX.Element | null {
  if (!portfolio) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {heldNetworks(portfolio).map((c) => (
        <ChainDot key={c.chainId} chainId={c.chainId} name={c.name} />
      ))}
    </span>
  );
}

/** Send, Receive and Swap, under the hero while the spot section shows. */
function SpotActions({
  wallet,
  status,
  portfolio,
  onOpen,
}: Readonly<{
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  portfolio: PortfolioResponse | undefined;
  onOpen: (open: Open) => void;
}>): JSX.Element {
  const blocked = actionBlock(wallet, status, 'send');
  const swapBlocked = actionBlock(wallet, status, 'swap');
  return (
    <div className="mb-6 flex justify-center gap-6 nav:mb-4 nav:items-center nav:gap-2">
      <div className="mr-auto hidden min-w-0 items-center gap-3 nav:flex">
        <h2 className="text-lg font-semibold text-ink">Spot</h2>
        <NetworkDots portfolio={portfolio} />
      </div>
      <ActionButton
        label="Send"
        icon={<SendIcon />}
        primary
        disabled={blocked !== undefined}
        title={blocked}
        onClick={() => {
          onOpen('send');
        }}
      />
      <ActionButton
        label="Receive"
        icon={<ReceiveIcon />}
        onClick={() => {
          onOpen('receive');
        }}
      />
      <ActionButton
        label="Swap"
        icon={<SwapIcon />}
        disabled={swapBlocked !== undefined}
        title={swapBlocked}
        onClick={() => {
          onOpen('swap');
        }}
      />
    </div>
  );
}

/**
 * The spot side of the page: in tabs that follow the finger what the wallet holds, its transactions,
 * its sends and swaps. Each tab stays once opened, and the page keeps its height between tabs.
 */
function SpotSection({
  tenantId,
  wallet,
  wallets,
  portfolio,
  money,
  tab,
  canManage,
  onTab,
  onSettled,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  portfolio: PortfolioResponse | undefined;
  money: Money;
  tab: Tab;
  canManage: boolean;
  onTab: (tab: Tab) => void;
  onSettled: () => Promise<void>;
}>): JSX.Element {
  const visited = useVisited(tab, TAB_KEYS);
  return (
    <SwipeTabs label="Spot" options={TABS} value={tab} onChange={onTab}>
      <KeptSection shown={tab === 'holdings'} visited={visited.has('holdings')}>
        <Holdings portfolio={portfolio} money={money} />
      </KeptSection>
      <KeptSection shown={tab === 'activity'} visited={visited.has('activity')}>
        <Activity tenantId={tenantId} walletId={wallet.id} />
      </KeptSection>
      <KeptSection shown={tab === 'sends'} visited={visited.has('sends')}>
        <AgentsLog
          tenantId={tenantId}
          wallets={wallets}
          portfolio={portfolio}
          walletId={wallet.id}
          onSettled={onSettled}
        />
      </KeptSection>
      <KeptSection shown={tab === 'swaps'} visited={visited.has('swaps')}>
        <SwapsList
          tenantId={tenantId}
          walletId={wallet.id}
          portfolio={portfolio}
          canManage={canManage}
          onSettled={onSettled}
        />
      </KeptSection>
    </SwipeTabs>
  );
}

/**
 * The page of one managed wallet (Agents): its whole value, the day's change and its profit, and
 * its two sides (3-10d), Spot and Perp, which pick the section under them, and the wallet's menu
 * (pause, edit, export, delete). Spot: Send, Receive and Swap, then in tabs what it holds, its
 * transactions on chain, what was sent and swapped from here. Perp: its accounts on the venues, one
 * at a time. The section chosen is kept, both stay mounted once opened; the wallet's value over time
 * and the bots that use it are beside both, under them on a phone.
 */
export function AgentWallet({
  tenantId,
  wallet,
  wallets,
  readWallets,
  status,
  onChanged,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  /** Its read wallets, one per network. */
  readWallets: readonly WalletSummary[];
  status: AgentsStatusResponse;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('holdings');
  const [chosen, setSection] = useWalletSection();
  const perps = useWalletPerps(tenantId, wallet);
  // A wallet without an address of a venue's kind has no account there: only its spot side.
  const section: Section = perps === null ? 'spot' : chosen;
  const sections = useVisited(section, WALLET_SECTIONS);
  const [open, setOpen] = useState<Open>('none');
  const [error, setError] = useState<string | null>(null);
  const loadPortfolio = useCallback(
    () => api.portfolio(tenantId, { managedWalletId: wallet.id, includeHidden: 'false' }),
    [tenantId, wallet.id],
  );
  const portfolio = useApiData(loadPortfolio, cacheKey('portfolio', tenantId, `managed:${wallet.id}`, false));
  const loadPnl = useCallback(() => api.pnl(tenantId, { managedWalletId: wallet.id }), [tenantId, wallet.id]);
  const pnl = useApiData(loadPnl, cacheKey('pnl', tenantId, `managed:${wallet.id}`));
  const money = useMoney(portfolio.data);
  const reloadPortfolio = portfolio.reload;
  const reloadAll = useCallback(async () => {
    await Promise.all([onChanged(), reloadPortfolio()]);
  }, [onChanged, reloadPortfolio]);
  const reloadSoon = useReloadSoon(reloadAll, AFTER_CHANGE_MS);
  // A send or a swap finished: the worker reads the wallet again, its balances land in a moment.
  const settled = useCallback(() => {
    reloadSoon();
    return Promise.resolve();
  }, [reloadSoon]);
  // Live while the page is in view (ADR 0052): new balances show by themselves, prices every minute.
  const reloadPnl = pnl.reload;
  const reloadPerps = perps?.reload;
  const reloadValues = useCallback(async () => {
    await Promise.all([reloadPortfolio(), reloadPnl(), reloadPerps?.()]);
  }, [reloadPortfolio, reloadPnl, reloadPerps]);
  const live = useLiveWallet(tenantId, wallet.id, reloadValues);
  const seen = useArrivals(portfolio.data, live.looks);
  const venueMoves = useVenueMoves(tenantId, wallet.id);
  const arrived = arrivalLines(seen, live.looks, venueMoves.moves);
  const received = (): void => {
    live.look(true).catch(() => undefined);
  };
  const togglePause = (): void => {
    const paused = wallet.pausedAt !== null;
    setError(null);
    const call = (): Promise<unknown> => api.setManagedWalletPaused(tenantId, wallet.id, !paused);
    (paused ? withReauth(call) : call())
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  const profit = walletProfit(
    pnl.data ? profitOf(pnl.data.total, money) : undefined,
    perps === null ? null : perps.profit,
    money,
  );
  return (
    <div className="space-y-6">
      <Link href="/agents?tab=wallets" className="inline-flex text-sm text-sub hover:text-ink">
        ← Agents
      </Link>
      <SignerNotice signer={status.signer} />
      {status.pausedAt ? (
        <Alert tone="warning">All wallets are paused since {formatDateTime(status.pausedAt)}.</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {portfolio.error === undefined ? null : <Alert tone="error">{errorMessage(portfolio.error)}</Alert>}
      <WalletHeader
        wallet={wallet}
        live={live.state}
        onMenu={
          status.canManage
            ? () => {
                setOpen('manage');
              }
            : undefined
        }
      />
      <Columns
        side={
          <div className="flex flex-col gap-10 lg:gap-7 lg:*:not-last:border-b lg:*:not-last:border-line lg:*:not-last:pb-7">
            {/* On a computer beside the total, whose story it tells; on a phone after the bots. */}
            <ValueOverTime tenantId={tenantId} walletId={wallet.id} money={money} />
            <WalletBots tenantId={tenantId} wallet={wallet} status={status} className="max-lg:order-first" />
          </div>
        }
      >
        <div className="space-y-6">
          <Worth
            portfolio={portfolio.data}
            total={walletTotal(portfolio.data?.totalUsd, perps === null ? null : perps.summary.value)}
            profit={profit}
            money={money}
            tiles={
              perps === null ? null : (
                <AccountTiles
                  portfolio={portfolio.data}
                  perps={perps}
                  section={section}
                  money={money}
                  onPick={setSection}
                />
              )
            }
          />
          <StatusLines lines={[...venueMoves.moves, ...arrived]} />
          <KeptSection shown={section === 'spot'} visited={sections.has('spot')}>
            <WorkArea>
              <SpotActions wallet={wallet} status={status} portfolio={portfolio.data} onOpen={setOpen} />
              <SpotSection
                tenantId={tenantId}
                wallet={wallet}
                wallets={wallets}
                portfolio={portfolio.data}
                money={money}
                tab={tab}
                canManage={status.canManage}
                onTab={setTab}
                onSettled={settled}
              />
            </WorkArea>
          </KeptSection>
          {perps === null ? null : (
            <KeptSection shown={section === 'perp'} visited={sections.has('perp')}>
              <WorkArea>
                <PerpAccounts
                  tenantId={tenantId}
                  wallet={wallet}
                  wallets={wallets}
                  status={status}
                  perps={perps}
                  money={money}
                  live={section === 'perp'}
                  holdings={portfolio.data?.assets}
                  onMoved={() => {
                    setTab('sends');
                    venueMoves.reload().catch(() => undefined);
                  }}
                  onOpened={onChanged}
                />
              </WorkArea>
            </KeptSection>
          )}
        </div>
      </Columns>
      <OpenSheets
        open={open}
        tenantId={tenantId}
        wallet={wallet}
        wallets={wallets}
        readWallets={readWallets}
        status={status}
        live={live.state}
        arrivals={arrived}
        setOpen={setOpen}
        onChanged={onChanged}
        onSent={setTab}
        onDeleted={async () => {
          await onChanged();
          router.push('/agents?tab=wallets');
        }}
        onTogglePause={togglePause}
        onReceived={received}
      />
    </div>
  );
}
