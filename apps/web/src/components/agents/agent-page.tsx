'use client';

import type {
  ActivityItem,
  AgentsStatusResponse,
  HistoryResponse,
  ManagedWalletView,
  MeasuresView,
  PortfolioResponse,
  TradeHistoryResponse,
  VenueAccountResponse,
  WalletSummary,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { ActivityList } from '@/components/activity-list.tsx';
import { Change, RangePicker, useRangePreference } from '@/components/range-picker.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { KeptSection, SwipeTabs, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Badge, Button, cn } from '@/components/ui.tsx';
import { ValueChart, type ChartPoint } from '@/components/value-chart.tsx';
import { goalLabel } from '@/lib/agents.ts';
import { avatarColors, avatarSeed, heldNetworks } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDate, formatDateTime, shortAddress } from '@/lib/format.ts';
import { CURRENCY_NAMES, useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { inCurrency, signed, tone } from '@/lib/pnl.ts';
import { useChoicePreference } from '@/lib/preferences.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { useReloadSoon } from '@/lib/use-poll.ts';
import { useVenueApi, type VenueApi } from '@/lib/venue-api.ts';
import { hasAccount, PERP_VENUES, type PerpVenue } from '@/lib/venues.ts';
import { perpNote, perpProfitUsd, perpValue, walletTotal } from '@/lib/wallet-value.ts';
import { PerpSection } from './perp-section.tsx';
import { WalletBots } from '@/components/bots/wallet-bots.tsx';
import { AgentsLog } from './log.tsx';
import {
  ActionButton,
  AgentAvatar,
  ChainChip,
  ChainDot,
  GLASS,
  MoreIcon,
  ReceiveIcon,
  SendIcon,
  SwapIcon,
} from './look.tsx';
import { AddressLine, SignerNotice } from './parts.tsx';
import { ReceiveSheet } from './receive.tsx';
import { SendSheet } from './send.tsx';
import { SwapSheet } from './swap.tsx';
import { SwapsList } from './swaps-list.tsx';
import { DayChange } from './values.tsx';
import { DeleteWallet, EditWallet, ExportWallet } from './wallet-sheets.tsx';

type Tab = 'holdings' | 'activity' | 'sends' | 'swaps';
/** The two sides of a managed wallet's page (3-10): what it holds on chain, and its perp account. */
type Section = 'spot' | 'perp';
const SECTION_KEYS: readonly Section[] = ['spot', 'perp'];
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
 * The wallet's profit: on chain, plus the perp account's once read (3-10f); a perp account that
 * cannot be read leaves the profit on chain.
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

/** One of the wallet's two accounts in the hero: tapping it shows its section. */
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
        'min-w-0 rounded-xl border px-3 py-2.5 text-left transition',
        selected
          ? 'border-emerald-400/60 bg-emerald-400/10 ring-1 ring-emerald-400/30'
          : 'border-white/10 bg-white/5 hover:border-white/25',
      )}
    >
      <span className={cn('block text-xs font-medium', selected ? 'text-emerald-200' : 'text-zinc-400')}>{label}</span>
      <span className="mt-0.5 block truncate text-lg font-semibold text-zinc-50 tabular-nums">
        {value === null ? '…' : money.format(value)}
      </span>
      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-zinc-400">
        <span className="truncate">{note}</span>
        {pnl === null ? null : (
          <span className={cn('shrink-0 tabular-nums', tone(pnl))}>{signed(pnl, money, 'fine')}</span>
        )}
      </span>
    </button>
  );
}

/** The two accounts side by side, Spot and Perp: the one picked is the section shown under them. */
function AccountTiles({
  portfolio,
  venueName,
  perp,
  section,
  money,
  onPick,
}: Readonly<{
  portfolio: PortfolioResponse | undefined;
  venueName: string;
  perp: ApiData<VenueAccountResponse>;
  section: Section;
  money: Money;
  onPick: (section: Section) => void;
}>): JSX.Element {
  const networks = portfolio ? heldNetworks(portfolio).length : 0;
  const note = perp.data
    ? perpNote(perp.data)
    : { text: perp.error === undefined ? 'Reading…' : 'Not read', pnl: null };
  return (
    <div className="grid grid-cols-2 gap-2">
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
        label={`Perp · ${venueName}`}
        value={perp.data ? String(perpValue(perp.data)) : null}
        note={note.text}
        pnl={note.pnl}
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
      className="grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 text-zinc-200 transition hover:bg-white/15"
    >
      <MoreIcon />
    </button>
  );
}

/**
 * Name, goal, the wallet's whole value (on chain and on the perp account), the day's change and the
 * profit, over a glow in the wallet's colours; under them its two accounts, which pick the section.
 * The wallet's menu (pause, edit, export, delete) sits at its top right (3-10h).
 */
function Hero({
  wallet,
  portfolio,
  total,
  profit,
  money,
  tiles,
  onMenu,
}: Readonly<{
  wallet: ManagedWalletView;
  portfolio: PortfolioResponse | undefined;
  /** In dollars: on chain plus the perp account; null while either is read. */
  total: string | null;
  profit: number | null | undefined;
  money: Money;
  /** The account tiles, for a wallet with a perp account. */
  tiles: ReactNode;
  /** Opens the wallet's menu; absent for members who cannot manage it. */
  onMenu: (() => void) | undefined;
}>): JSX.Element {
  const [from, to] = avatarColors(avatarSeed(wallet));
  const networks = portfolio && tiles === null ? heldNetworks(portfolio) : [];
  return (
    <div className={cn(GLASS, 'relative overflow-hidden p-5 sm:p-6')}>
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -right-16 size-72 rounded-full opacity-30 blur-3xl"
        style={{ backgroundImage: `radial-gradient(circle, ${from}, transparent 70%)` }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-28 -left-20 size-72 rounded-full opacity-20 blur-3xl"
        style={{ backgroundImage: `radial-gradient(circle, ${to}, transparent 70%)` }}
      />
      <div className="relative space-y-4">
        <div className="flex items-center gap-3">
          <AgentAvatar seed={avatarSeed(wallet)} name={wallet.name} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold tracking-tight text-zinc-50">{wallet.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <Badge>{goalLabel(wallet.goal)}</Badge>
              {wallet.origin === 'imported' ? <Badge>Imported</Badge> : null}
              {wallet.pausedAt ? <Badge tone="warn">Paused</Badge> : <Badge tone="good">Running</Badge>}
            </div>
          </div>
          {onMenu ? <MenuButton onOpen={onMenu} /> : null}
        </div>
        <div>
          <button
            type="button"
            onClick={money.cycle}
            title={`Show in ${CURRENCY_NAMES[money.next]}`}
            className="block text-left text-4xl font-semibold tracking-tight text-zinc-50 tabular-nums hover:text-emerald-200 sm:text-5xl"
          >
            {total === null ? '…' : money.format(total)}
          </button>
          <div className="mt-2 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {portfolio ? <DayChange portfolio={portfolio} money={money} /> : null}
            {profit === undefined ? null : (
              <span className={cn('tabular-nums', tone(profit))}>
                {signed(profit, money, 'fine')}
                <span className="ml-1 text-zinc-500">profit</span>
              </span>
            )}
          </div>
        </div>
        {tiles}
        {networks.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {networks.map((c) => (
              <ChainChip key={c.chainId} chainId={c.chainId} name={c.name} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The value of the wallet over time, in the currency shown. */
function ValueCard({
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
    <div className={cn(GLASS, 'overflow-hidden p-4 sm:p-6')}>
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-zinc-300">Value</h2>
        <Change
          points={points}
          range={range}
          format={(amount) => money.formatAmount(amount, 'fine')}
          unit={CURRENCY_NAMES[money.currency]}
        />
      </div>
      {history.error === undefined ? (
        <div className="-mx-4 mt-3 sm:-mx-6">
          <ValueChart points={points} busy={history.data?.range !== range} format={money.formatAmount} />
        </div>
      ) : (
        <p className="py-6 text-sm text-zinc-500">{errorMessage(history.error)}</p>
      )}
      <div className="mt-3 flex justify-center">
        <RangePicker value={range} onChange={setRange} />
      </div>
    </div>
  );
}

/** What the wallet holds, network by network, the largest first. */
function Holdings({ portfolio, money }: Readonly<{ portfolio: PortfolioResponse | undefined; money: Money }>) {
  if (!portfolio) return <p className="py-6 text-center text-sm text-zinc-500">Loading…</p>;
  if (portfolio.assets.length === 0) {
    return <p className="py-6 text-center text-sm text-zinc-500">Nothing yet: use Receive to fund this wallet.</p>;
  }
  const chains = new Map(portfolio.byChain.map((c) => [c.chainId, c.name]));
  return (
    <ul className="divide-y divide-white/5">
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
              <span className="block truncate font-medium text-zinc-100">{a.symbol ?? a.name ?? 'Unknown'}</span>
              <span className="block truncate text-xs text-zinc-400">
                {chain}
                {contract === null ? '' : ` · ${shortAddress(contract)}`}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-sm font-medium text-zinc-100 tabular-nums">{money.format(a.valueUsd)}</span>
              <span className="block text-xs text-zinc-400 tabular-nums">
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
  if (!first.data) return <p className="py-6 text-center text-sm text-zinc-500">Loading…</p>;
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
      {first.data.syncing ? <p className="text-xs text-zinc-500">Older transactions are still being read.</p> : null}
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
    'flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-left text-sm transition hover:border-white/20 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <Sheet open onClose={onClose} title={wallet.name}>
      <div className="space-y-2">
        <button type="button" className={row} onClick={onTogglePause}>
          <span className="text-zinc-100">{wallet.pausedAt ? 'Resume' : 'Pause'}</span>
          <span className="text-xs text-zinc-500">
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
          <span className="text-zinc-100">Edit</span>
          <span className="text-xs text-zinc-500">Name and goal</span>
        </button>
        <button
          type="button"
          className={row}
          disabled={!ready}
          onClick={() => {
            onPick('export');
          }}
        >
          <span className="text-zinc-100">Export</span>
          <span className="text-xs text-zinc-500">Its phrase or key</span>
        </button>
        <button
          type="button"
          className={row}
          onClick={() => {
            onPick('delete');
          }}
        >
          <span className="text-red-300">Delete</span>
          <span className="text-xs text-zinc-500">Export it first</span>
        </button>
        <div className="space-y-1 pt-2">
          {wallet.evmAddress ? <AddressLine label="EVM" address={wallet.evmAddress} /> : null}
          {wallet.solanaAddress ? <AddressLine label="Solana" address={wallet.solanaAddress} /> : null}
          <p className="pt-1 text-xs text-zinc-500">
            {wallet.origin === 'imported' ? 'Imported' : 'Created'} {formatDate(wallet.createdAt)}
            {wallet.lastExportedAt ? ` · exported ${formatDate(wallet.lastExportedAt)}` : ''}
          </p>
        </div>
      </div>
    </Sheet>
  );
}

/** The perp account's value for the total: null without one, undefined while it is read. */
function perpTotal(account: ApiData<VenueAccountResponse> | null): number | null | undefined {
  if (account === null) return null;
  if (account.data) return perpValue(account.data);
  // Not readable: the total shows the wallet on chain rather than nothing.
  return account.error === undefined ? undefined : null;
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

/** Send, Receive and Swap, under the hero while the spot section shows. */
function SpotActions({
  wallet,
  status,
  onOpen,
}: Readonly<{
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  onOpen: (open: Open) => void;
}>): JSX.Element {
  const blocked = actionBlock(wallet, status, 'send');
  const swapBlocked = actionBlock(wallet, status, 'swap');
  return (
    <div className="flex justify-center gap-6">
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
 * its sends and swaps. Each tab stays once opened, and the card keeps its height between tabs.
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
    <div className={cn(GLASS, 'p-4 sm:p-6')}>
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
    </div>
  );
}

/** The venue whose account the page shows: the only one so far. */
const VENUE: PerpVenue = PERP_VENUES.hyperliquid;

const noAccount = (): Promise<never> => Promise.reject(new Error('No account on this venue'));

/** The perp account of a wallet, read for the hero and the perp section (null without an address there). */
function usePerpAccount(calls: VenueApi, hasPerp: boolean): ApiData<VenueAccountResponse> | null {
  const account = useApiData(hasPerp ? calls.account : noAccount, hasPerp ? calls.key('account') : undefined);
  return hasPerp ? account : null;
}

/** The closed positions of the perp account, shared with its History tab (null without one). */
function usePerpHistory(calls: VenueApi, hasPerp: boolean): ApiData<TradeHistoryResponse> | null {
  const history = useApiData(hasPerp ? calls.history : noAccount, hasPerp ? calls.key('history') : undefined);
  return hasPerp ? history : null;
}

/** The open positions, as one key: it changes when one opens, closes or changes size. */
function positionsKey(account: ApiData<VenueAccountResponse> | null): string | undefined {
  return account?.data?.positions.map((p) => `${p.market}:${p.size}`).join('|');
}

/** Reads the closed positions again when the open ones change: one may have just closed. */
function useHistoryAfterCloses(
  account: ApiData<VenueAccountResponse> | null,
  history: ApiData<TradeHistoryResponse> | null,
): void {
  const key = positionsKey(account);
  const seen = useRef(key);
  const reload = history?.reload;
  useEffect(() => {
    const before = seen.current;
    if (key === undefined || key === before) return;
    seen.current = key;
    if (before !== undefined) reload?.().catch(() => undefined);
  }, [key, reload]);
}

/**
 * The page of one managed wallet (Agents): its whole value, the day's change and its profit, and
 * its two accounts (3-10d), Spot and Perp, which pick the section under them, and the wallet's menu
 * (pause, edit, export, delete). Spot: Send, Receive and Swap, then in tabs what it holds, its transactions on
 * chain, what was sent and swapped from here. Perp: its account on the venue. The section chosen is
 * kept, both stay mounted once opened; then the bots that use the wallet, and its value over time.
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
  const [chosen, setSection] = useChoicePreference<Section>('agents-wallet-section', SECTION_KEYS, 'spot');
  const calls = useVenueApi(tenantId, wallet.id, VENUE.slug);
  const hasPerp = hasAccount(VENUE, wallet);
  const perpAccount = usePerpAccount(calls, hasPerp);
  const perpHistory = usePerpHistory(calls, hasPerp);
  // A wallet without an address of the venue's kind has no account there: only its spot side.
  const section: Section = perpAccount === null ? 'spot' : chosen;
  const sections = useVisited(section, SECTION_KEYS);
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
  const received = (): void => {
    api.refresh(tenantId, {}).catch(() => undefined);
    reloadSoon();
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
  useHistoryAfterCloses(perpAccount, perpHistory);
  const perpProfit = perpAccount === null || perpHistory === null ? null : perpProfitUsd(perpHistory, perpAccount);
  const profit = walletProfit(pnl.data ? profitOf(pnl.data.total, money) : undefined, perpProfit, money);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/agents?tab=wallets" className="inline-flex text-sm text-zinc-400 hover:text-zinc-100">
        ← Agents
      </Link>
      <SignerNotice signer={status.signer} />
      {status.pausedAt ? (
        <Alert tone="warning">All wallets are paused since {formatDateTime(status.pausedAt)}.</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {portfolio.error === undefined ? null : <Alert tone="error">{errorMessage(portfolio.error)}</Alert>}
      <Hero
        wallet={wallet}
        portfolio={portfolio.data}
        total={walletTotal(portfolio.data?.totalUsd, perpTotal(perpAccount))}
        profit={profit}
        money={money}
        tiles={
          perpAccount === null ? null : (
            <AccountTiles
              portfolio={portfolio.data}
              venueName={VENUE.name}
              perp={perpAccount}
              section={section}
              money={money}
              onPick={setSection}
            />
          )
        }
        onMenu={
          status.canManage
            ? () => {
                setOpen('manage');
              }
            : undefined
        }
      />
      <KeptSection shown={section === 'spot'} visited={sections.has('spot')}>
        <div className="space-y-5">
          <SpotActions wallet={wallet} status={status} onOpen={setOpen} />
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
        </div>
      </KeptSection>
      {perpAccount === null ? null : (
        <KeptSection shown={section === 'perp'} visited={sections.has('perp')}>
          <PerpSection
            tenantId={tenantId}
            venue={VENUE}
            wallet={wallet}
            status={status}
            account={perpAccount}
            live={section === 'perp'}
            holdings={portfolio.data?.assets}
            onMoved={() => {
              setTab('sends');
            }}
          />
        </KeptSection>
      )}
      <WalletBots tenantId={tenantId} walletId={wallet.id} />
      <ValueCard tenantId={tenantId} walletId={wallet.id} money={money} />
      <OpenSheets
        open={open}
        tenantId={tenantId}
        wallet={wallet}
        wallets={wallets}
        readWallets={readWallets}
        status={status}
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
