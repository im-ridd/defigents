'use client';

import type {
  AgentsStatusResponse,
  FlattenView,
  LiquidationGuardBody,
  ManagedWalletView,
  PlaceOrderBody,
  PortfolioResponse,
  ProtectPositionBody,
  TradeOrderView,
  VenueAccountResponse,
  VenueMarketsResponse,
  VenueMarketView,
  VenuePositionView,
} from '@defigents/api-contract';
import { useEffect, useRef, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { KeptSection, SwipeTabs, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Badge, Button, cn, Field } from '@/components/ui.tsx';
import { feeCoin, fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { alertPercent } from '@/lib/emergency.ts';
import { depositProblem, idleSpot, withdrawProblem, type TransferDirection } from '@/lib/venue-funds.ts';
import { errorMessage, withReauth, withReauthIfAsked } from '@/lib/passkeys.ts';
import { groupOrders, isLive } from '@/lib/trade.ts';
import { useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { useVenueApi, type VenueApi } from '@/lib/venue-api.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { ActionButton, DepositIcon, GLASS, TradeIcon, TransferIcon, WithdrawIcon } from './look.tsx';
import { ConfirmButton, FlattenNotice, GuardLine, GuardSheet } from './emergency.tsx';
import { ProtectSheet } from './exits.tsx';
import { PerpHistory } from './perp-history.tsx';
import { PositionCard, type PositionActions } from './position-card.tsx';
import { OrdersList, TradeSheet, type LoadCandles } from './trade.tsx';
import { TransferSheet } from './venue-transfer.tsx';

/** USDC on the venues and on the chains it comes from. */
const USDC_DECIMALS = 6;
/** How often live orders are read again while the engine works on them. */
const ORDERS_POLL_MS = 4000;
/**
 * While the perp section shows: how often the account (positions, PnL, margin) and the marks are
 * read again. The API keeps the marks 5 s, so the venue is asked at most that often for them.
 */
const LIVE_POLL_MS = 5000;
/** And the orders, also when none is live: a take profit or a stop may have filled meanwhile. */
const ORDERS_LIVE_POLL_MS = 15_000;

type Move = 'deposit' | 'withdraw' | 'transfer';

/** Why an action on the account is off, or nothing when it can be used. */
function blockOf(
  move: Move | 'trading' | 'reduce',
  wallet: ManagedWalletView,
  status: AgentsStatusResponse,
): string | undefined {
  if (!status.canManage) return 'Only owners and admins can do this';
  if (status.signer !== 'ready') return 'The signer is not ready';
  // A withdrawal only brings the funds back to the wallet, a move between spot and perp keeps them in
  // the account, a close or a cancel only lowers the risk: they go through while paused.
  const paused = status.pausedAt !== null || wallet.pausedAt !== null;
  if (move !== 'withdraw' && move !== 'transfer' && move !== 'reduce' && paused) return 'Paused: resume it first';
  return undefined;
}

function TradingBadge({ account }: Readonly<{ account: VenueAccountResponse }>): JSX.Element {
  if (account.trading === 'enabled') {
    const until = account.tradingKeyExpiresAt;
    return (
      <span
        title={
          until
            ? `The trading key is valid until ${formatDate(until)}. It can place orders, never withdraw.`
            : 'The trading key can place orders, never withdraw.'
        }
      >
        <Badge tone="good">Trading on</Badge>
      </span>
    );
  }
  if (account.trading === 'unknown') return <Badge>Trading unknown</Badge>;
  return <Badge>Trading off</Badge>;
}

function Figure({ label, value }: Readonly<{ label: string; value: string }>): JSX.Element {
  return (
    <div className="min-w-0">
      <p className="text-xs text-zinc-400">{label}</p>
      <p className="mt-0.5 text-sm font-medium text-zinc-100 tabular-nums">{value}</p>
    </div>
  );
}

/** Why the wallet or the account cannot pay this move (3-10g), or null. */
function moveProblem(
  move: Move,
  units: bigint,
  venue: PerpVenue,
  account: VenueAccountResponse,
  holdings: PortfolioResponse['assets'] | undefined,
): string | null {
  if (move === 'withdraw') return withdrawProblem(units, account);
  return account.deposit ? depositProblem(units, account.deposit, venue.chainName, holdings) : null;
}

/** One amount of USDC to move, with the venue's rules written next to it. */
function MoveSheet({
  move,
  venue,
  account,
  walletName,
  holdings,
  onClose,
  onMove,
}: Readonly<{
  move: Move;
  venue: PerpVenue;
  account: VenueAccountResponse;
  walletName: string;
  /** What the wallet holds on chain: a deposit needs its USDC there, and the coin of the fees. */
  holdings: PortfolioResponse['assets'] | undefined;
  onClose: () => void;
  onMove: (units: string) => Promise<void>;
}>): JSX.Element {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const units = toBaseUnits(typed, USDC_DECIMALS);
  const minimum = move === 'deposit' && account.deposit ? BigInt(account.deposit.minimum) : 1n;
  const tooSmall = units !== null && BigInt(units) < minimum;
  const smallest = fromBaseUnits(minimum.toString(), USDC_DECIMALS);
  const short = units === null ? null : moveProblem(move, BigInt(units), venue, account, holdings);
  const submit = (): void => {
    if (units === null) return;
    setBusy(true);
    setError(null);
    onMove(units)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const deposit = move === 'deposit';
  return (
    <Sheet open onClose={onClose} title={deposit ? `Deposit to ${venue.name}` : `Withdraw from ${venue.name}`}>
      <div className="space-y-4">
        <Field
          label="Amount (USDC)"
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          hint={
            deposit
              ? `USDC on ${venue.chainName} from ${walletName}, at least ${smallest}: the venue's bridge keeps smaller deposits.`
              : `Up to ${formatUsd(account.withdrawable)}, back to ${walletName} on ${venue.chainName}. The venue keeps ${venue.withdrawalFee} USDC.`
          }
        />
        {deposit && tooSmall ? (
          <Alert tone="warning">
            {venue.name} loses deposits under {smallest} USDC.
          </Alert>
        ) : null}
        {short === null ? null : <Alert tone="warning">{short}</Alert>}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button className="w-full" busy={busy} disabled={units === null || tooSmall || short !== null} onClick={submit}>
          {deposit ? 'Deposit' : 'Withdraw'}
        </Button>
        <p className="text-center text-xs text-zinc-500">You confirm with your passkey.</p>
      </div>
    </Sheet>
  );
}

/** What the account needs before it can trade: USDC on the venue, brought from its chain. */
function FundsGuide({
  venue,
  account,
  walletName,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse; walletName: string }>): JSX.Element | null {
  if (idleSpot(account)) {
    return (
      <Alert tone="info">
        {formatUsd(account.spotUsdc)} of USDC is on the spot balance: orders use the perp balance only. Move it with
        &quot;Spot ↔ Perp&quot;.
      </Alert>
    );
  }
  if (Number(account.equity) > 0) return null;
  if (account.network === 'testnet') {
    return (
      <Alert tone="info">
        Testnet: fake USDC. Fund this account from the{' '}
        <a href={venue.faucet} target="_blank" rel="noreferrer" className="underline">
          faucet
        </a>{' '}
        (it asks for an address that used the mainnet).
      </Alert>
    );
  }
  return (
    <Alert tone="info">
      To trade, this account needs USDC. Deposit it from {walletName} on {venue.chainName}: the wallet needs the USDC
      there and a little {feeCoin(venue.chain).symbol} on {venue.chainName} to pay the deposit&apos;s network fee.
      Trading on {venue.name} itself costs no gas.
      {account.trading === 'enabled'
        ? ''
        : ` Deposit first: ${venue.name} enables trading only on an account that holds funds.`}
    </Alert>
  );
}

function Positions({
  account,
  marks,
  orders,
  alertAt,
  actions,
}: Readonly<{
  account: VenueAccountResponse;
  marks: ReadonlyMap<string, string | null>;
  orders: readonly TradeOrderView[];
  alertAt: number;
  actions: PositionActions | undefined;
}>): JSX.Element {
  if (account.positions.length === 0) return <p className="text-sm text-zinc-500">No open positions.</p>;
  return (
    <ul className="space-y-2">
      {account.positions.map((p) => (
        <PositionCard
          key={p.market}
          position={p}
          mark={marks.get(p.market) ?? null}
          orders={orders}
          alertAt={alertAt}
          actions={actions}
        />
      ))}
    </ul>
  );
}

/** What the card knows of the emergencies: the guard, the flatten, and what Flatten would end. */
interface Emergency {
  guard: LiquidationGuardBody | undefined;
  flatten: FlattenView | null | undefined;
  /** Orders still live: Flatten cancels them too. */
  liveOrders: number;
  onFlatten: () => Promise<void>;
  /** Absent for members who cannot change the guard. */
  onEditGuard: (() => void) | undefined;
}

/** Flatten, offered while something is open and no flatten is under way. */
function FlattenButton({
  account,
  emergency,
}: Readonly<{ account: VenueAccountResponse; emergency: Emergency }>): JSX.Element | null {
  const busy = emergency.flatten?.status === 'open';
  if (busy || (account.positions.length === 0 && emergency.liveOrders === 0)) return null;
  return (
    <span title="Cancels every order and closes every position at the market. The wallet stays as it is.">
      <ConfirmButton label="Flatten" confirm="Close everything?" onConfirm={emergency.onFlatten} />
    </span>
  );
}

interface AccountActions {
  busy: boolean;
  onEnable: () => void;
  onTrade: () => void;
  onOpen: (open: Exclude<Open, null>) => void;
}

/**
 * The perp section's round buttons, under the hero: Trade (or Enable trading first), Deposit,
 * Withdraw, and Spot ↔ Perp to move USDC between the account's two balances. The liquidation guard
 * is set from its line in the card; pausing, editing, exporting and deleting are the wallet's own,
 * under the hero's menu.
 */
function PerpActions({
  account,
  wallet,
  status,
  actions,
}: Readonly<{
  account: VenueAccountResponse | undefined;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  actions: AccountActions;
}>): JSX.Element {
  const tradingBlock = account ? blockOf('trading', wallet, status) : 'Reading the account…';
  const depositBlock = account?.deposit ? blockOf('deposit', wallet, status) : 'Deposits are not open here';
  const withdrawBlock = account ? blockOf('withdraw', wallet, status) : 'Reading the account…';
  const transferBlock = account ? blockOf('transfer', wallet, status) : 'Reading the account…';
  const nothingToMove = account !== undefined && !idleSpot(account) && Number(account.withdrawable) <= 0;
  const enabled = account?.trading === 'enabled';
  return (
    <div className="flex justify-center gap-4 sm:gap-6">
      {enabled || account === undefined ? (
        <ActionButton
          label="Trade"
          icon={<TradeIcon />}
          primary
          disabled={tradingBlock !== undefined}
          title={tradingBlock}
          onClick={actions.onTrade}
        />
      ) : (
        <ActionButton
          label={actions.busy ? 'Enabling…' : 'Enable'}
          icon={<TradeIcon />}
          primary
          disabled={tradingBlock !== undefined || actions.busy}
          title={tradingBlock ?? 'Enable trading: the signer gets a key that can trade, never withdraw'}
          onClick={actions.onEnable}
        />
      )}
      <ActionButton
        label="Deposit"
        icon={<DepositIcon />}
        disabled={depositBlock !== undefined}
        title={depositBlock}
        onClick={() => {
          actions.onOpen('deposit');
        }}
      />
      <ActionButton
        label="Withdraw"
        icon={<WithdrawIcon />}
        disabled={withdrawBlock !== undefined || Number(account?.withdrawable ?? 0) <= 0}
        title={withdrawBlock ?? (Number(account?.withdrawable ?? 0) <= 0 ? 'Nothing free to withdraw' : undefined)}
        onClick={() => {
          actions.onOpen('withdraw');
        }}
      />
      <ActionButton
        label="Spot ↔ Perp"
        icon={<TransferIcon />}
        disabled={transferBlock !== undefined || nothingToMove}
        title={transferBlock ?? (nothingToMove ? 'Nothing to move' : 'Move USDC between the spot and perp balances')}
        onClick={() => {
          actions.onOpen('transfer');
        }}
      />
    </div>
  );
}

/** The account in figures under the card's title: what is free, in use, and on the spot balance. */
function AccountFigures({ account }: Readonly<{ account: VenueAccountResponse }>): JSX.Element {
  return (
    <div className="grid grid-cols-3 gap-3">
      <Figure label="Free" value={formatUsd(account.withdrawable)} />
      <Figure label="Margin used" value={formatUsd(account.marginUsed)} />
      <Figure label="Spot USDC" value={formatUsd(account.spotUsdc)} />
    </div>
  );
}

/** The live orders as the Orders tab lists them: a synthetic exit's carrier is folded into it. */
function liveRows(orders: readonly TradeOrderView[] | undefined): number {
  return orders ? groupOrders(orders).rows.filter(isLive).length : 0;
}

type PerpTab = 'positions' | 'orders' | 'history';
const PERP_TAB_KEYS: readonly PerpTab[] = ['positions', 'orders', 'history'];

function perpTabs(account: VenueAccountResponse | undefined, live: number): { value: PerpTab; label: string }[] {
  const positions = account?.positions.length ?? 0;
  return [
    { value: 'positions', label: positions > 0 ? `Positions (${String(positions)})` : 'Positions' },
    { value: 'orders', label: live > 0 ? `Orders (${String(live)})` : 'Orders' },
    { value: 'history', label: 'History' },
  ];
}

/** Positions, orders and closed positions in tabs that follow the finger; each tab kept once opened. */
function PerpTabs({
  calls,
  account,
  marks,
  orders,
  emergency,
  positionActions,
  canCancel,
  onCancel,
}: Readonly<{
  calls: VenueApi;
  account: VenueAccountResponse | undefined;
  marks: ReadonlyMap<string, string | null>;
  orders: readonly TradeOrderView[] | undefined;
  emergency: Emergency;
  positionActions: PositionActions | undefined;
  canCancel: boolean;
  onCancel: (orderId: string) => Promise<void>;
}>): JSX.Element {
  const [tab, setTab] = useState<PerpTab>('positions');
  const visited = useVisited(tab, PERP_TAB_KEYS);
  const loading = <p className="text-sm text-zinc-500">Loading…</p>;
  return (
    <SwipeTabs label="Perp" options={perpTabs(account, liveRows(orders))} value={tab} onChange={setTab}>
      <KeptSection shown={tab === 'positions'} visited={visited.has('positions')}>
        {account ? (
          <Positions
            account={account}
            marks={marks}
            orders={orders ?? []}
            alertAt={alertPercent(emergency.guard)}
            actions={positionActions}
          />
        ) : (
          loading
        )}
      </KeptSection>
      <KeptSection shown={tab === 'orders'} visited={visited.has('orders')}>
        {orders ? <OrdersList orders={orders} canCancel={canCancel} onCancel={onCancel} /> : loading}
      </KeptSection>
      <KeptSection shown={tab === 'history'} visited={visited.has('history')}>
        <PerpHistory calls={calls} openPositions={account?.positions.length} />
      </KeptSection>
    </SwipeTabs>
  );
}

function marksOf(markets: readonly VenueMarketView[] | undefined): ReadonlyMap<string, string | null> {
  return new Map((markets ?? []).map((m) => [m.market, m.mark]));
}

/**
 * The wallet's orders, read again every few seconds while the engine works on some: when one ends,
 * the account is read again too (a fill moves the positions).
 */
function useOrders(
  calls: VenueApi,
  onSettled: () => Promise<void>,
): {
  orders: readonly TradeOrderView[] | undefined;
  flatten: FlattenView | null | undefined;
  live: number;
  reload: () => Promise<void>;
} {
  const data = useApiData(calls.orders, calls.key('orders'));
  const reload = data.reload;
  const flatten = data.data?.flatten;
  // A flatten under way counts as work: its closes come a moment after the cancels.
  const live = (data.data?.orders.filter(isLive).length ?? 0) + (flatten?.status === 'open' ? 1 : 0);
  useEffect(() => {
    if (live === 0) return undefined;
    const timer = setInterval(() => {
      void reload();
    }, ORDERS_POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [live, reload]);
  const previous = useRef(live);
  useEffect(() => {
    if (live < previous.current) void onSettled();
    previous.current = live;
  }, [live, onSettled]);
  return { orders: data.data?.orders, flatten, live, reload };
}

type Open = Move | 'trade' | 'guard' | null;

interface SheetHandlers {
  move: (kind: Exclude<Move, 'transfer'>, units: string) => Promise<void>;
  transfer: (direction: TransferDirection, units: string) => Promise<void>;
  place: (body: PlaceOrderBody) => Promise<void>;
  saveGuard: (body: LiquidationGuardBody) => Promise<void>;
  protect: (body: ProtectPositionBody) => Promise<void>;
  candles: LoadCandles;
}

/** The card's sheets: one open at a time. */
function CardSheets({
  venue,
  open,
  account,
  walletName,
  holdings,
  markets,
  guard,
  protectedPosition,
  onClose,
  handlers,
}: Readonly<{
  venue: PerpVenue;
  open: Open;
  account: VenueAccountResponse | undefined;
  holdings: PortfolioResponse['assets'] | undefined;
  walletName: string;
  markets: { data?: VenueMarketsResponse | undefined; error?: unknown };
  guard: LiquidationGuardBody | undefined;
  protectedPosition: VenuePositionView | undefined;
  onClose: () => void;
  handlers: SheetHandlers;
}>): JSX.Element | null {
  if (protectedPosition) {
    return (
      <ProtectSheet
        venueName={venue.name}
        position={protectedPosition}
        market={markets.data?.markets.find((m) => m.market === protectedPosition.market)}
        onClose={onClose}
        onProtect={handlers.protect}
      />
    );
  }
  if (account && (open === 'deposit' || open === 'withdraw')) {
    return (
      <MoveSheet
        move={open}
        venue={venue}
        account={account}
        walletName={walletName}
        holdings={holdings}
        onClose={onClose}
        onMove={(units) => handlers.move(open, units)}
      />
    );
  }
  if (account && open === 'transfer') {
    return <TransferSheet venueName={venue.name} account={account} onClose={onClose} onTransfer={handlers.transfer} />;
  }
  if (open === 'guard' && guard) {
    return <GuardSheet venueName={venue.name} guard={guard} onClose={onClose} onSave={handlers.saveGuard} />;
  }
  if (open !== 'trade') return null;
  if (markets.data) {
    return (
      <TradeSheet
        venueName={venue.name}
        markets={markets.data}
        free={account?.withdrawable ?? null}
        positions={account?.positions ?? []}
        loadCandles={handlers.candles}
        onClose={onClose}
        onPlace={handlers.place}
      />
    );
  }
  return markets.error === undefined ? null : <Alert tone="error">{errorMessage(markets.error)}</Alert>;
}

/** The card of the perp section: the account's figures, the guard, Flatten, then positions and orders. */
function PerpCard({
  venue,
  calls,
  account,
  walletName,
  error,
  marks,
  orders,
  emergency,
  canReduce,
  positionActions,
  onCancel,
}: Readonly<{
  venue: PerpVenue;
  calls: VenueApi;
  account: ApiData<VenueAccountResponse>;
  walletName: string;
  error: string | null;
  marks: ReadonlyMap<string, string | null>;
  orders: readonly TradeOrderView[] | undefined;
  emergency: Emergency;
  /** Closing, protecting and cancelling are allowed (also while paused). */
  canReduce: boolean;
  positionActions: PositionActions;
  onCancel: (orderId: string) => Promise<void>;
}>): JSX.Element {
  const data = account.data;
  const trading = data?.trading === 'enabled';
  return (
    <section className={cn(GLASS, 'space-y-4 p-4 sm:p-6')}>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-50">
          {venue.name}
          {data?.network === 'testnet' ? <Badge tone="warn">Testnet</Badge> : null}
          {data ? <TradingBadge account={data} /> : null}
        </h2>
        {data && canReduce && trading ? <FlattenButton account={data} emergency={emergency} /> : null}
      </div>
      {account.error === undefined ? null : <Alert tone="error">{errorMessage(account.error)}</Alert>}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <FlattenNotice flatten={emergency.flatten} />
      {data ? <AccountFigures account={data} /> : null}
      {trading ? <GuardLine guard={emergency.guard} onEdit={emergency.onEditGuard} /> : null}
      {data ? <FundsGuide venue={venue} account={data} walletName={walletName} /> : null}
      <PerpTabs
        calls={calls}
        account={data}
        marks={marks}
        orders={orders}
        emergency={emergency}
        positionActions={canReduce && trading ? positionActions : undefined}
        canCancel={canReduce}
        onCancel={onCancel}
      />
    </section>
  );
}

/**
 * The perp section of a managed wallet's page (Agents 3-5 to 3-7, laid out again in 3-10d), for its
 * account on one venue: its round buttons (Trade, Deposit, Withdraw, Spot ↔ Perp; 3-10h), then a card with the account's
 * figures, the guard, Flatten, and its positions and orders in tabs. While it shows, the account and
 * the marks are read again every 5 seconds, so prices, PnL and the positions follow the market
 * (3-10i). Enabling trading, depositing, withdrawing and placing an order ask for the passkey;
 * closing or protecting a position, cancelling an order, Flatten and moving USDC between spot and
 * perp do not. Deposits and withdrawals show up among the wallet's sends. The account itself is read
 * by the page, which shows its value in the hero.
 */
export function PerpSection({
  tenantId,
  venue,
  wallet,
  status,
  account,
  live,
  holdings,
  onMoved,
}: Readonly<{
  tenantId: string;
  venue: PerpVenue;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  account: ApiData<VenueAccountResponse>;
  /** The section shows: its account, marks and orders are read again every few seconds. */
  live: boolean;
  /** What the wallet holds on chain (its portfolio): a deposit is checked against it. */
  holdings: PortfolioResponse['assets'] | undefined;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): JSX.Element {
  const calls = useVenueApi(tenantId, wallet.id, venue.slug);
  const markets = useApiData(calls.markets, calls.key('markets'));
  const reload = account.reload;
  const orders = useOrders(calls, reload);
  usePoll(reload, LIVE_POLL_MS, live);
  usePoll(markets.reload, LIVE_POLL_MS, live);
  usePoll(orders.reload, ORDERS_LIVE_POLL_MS, live);
  const guard = useApiData(calls.guard, calls.key('guard'));
  const [open, setOpen] = useState<Open>(null);
  /** The market of the position whose exits are being set. */
  const [protecting, setProtecting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enable = (): void => {
    setBusy(true);
    setError(null);
    withReauth(calls.enableTrading)
      .then(() => reload())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const transfer = async (direction: TransferDirection, units: string): Promise<void> => {
    await calls.move({ amount: units, direction });
    setOpen(null);
    await reload();
  };
  const move = async (kind: Exclude<Move, 'transfer'>, units: string): Promise<void> => {
    await withReauth(() => (kind === 'deposit' ? calls.deposit(units) : calls.withdraw(units)));
    setOpen(null);
    onMoved();
    await reload();
  };
  const place = async (body: PlaceOrderBody): Promise<void> => {
    await withReauth(() => calls.place(body));
    setOpen(null);
    await orders.reload();
  };
  const closePosition = async (market: string, percent: number): Promise<void> => {
    setError(null);
    try {
      await calls.close({ market, percent });
      await orders.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  const protect = async (body: ProtectPositionBody): Promise<void> => {
    await calls.protect(body);
    setProtecting(null);
    await orders.reload();
  };
  const openProtect = (market: string): void => {
    setProtecting(market);
    void markets.reload();
  };
  const cancel = async (orderId: string): Promise<void> => {
    await calls.cancel(orderId);
    await orders.reload();
  };
  const flatten = async (): Promise<void> => {
    setError(null);
    try {
      await calls.flatten();
      await orders.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  const saveGuard = async (body: LiquidationGuardBody): Promise<void> => {
    await withReauthIfAsked(() => calls.setGuard(body));
    setOpen(null);
    await guard.reload();
  };
  const openTrade = (): void => {
    setOpen('trade');
    void markets.reload();
  };
  const data = account.data;
  const canReduce = blockOf('reduce', wallet, status) === undefined;
  const emergency: Emergency = {
    guard: guard.data,
    flatten: orders.flatten,
    liveOrders: orders.orders?.filter(isLive).length ?? 0,
    onFlatten: flatten,
    onEditGuard: status.canManage
      ? () => {
          setOpen('guard');
        }
      : undefined,
  };
  return (
    <div className="space-y-5">
      <PerpActions
        account={data}
        wallet={wallet}
        status={status}
        actions={{ busy, onEnable: enable, onTrade: openTrade, onOpen: setOpen }}
      />
      <PerpCard
        venue={venue}
        calls={calls}
        account={account}
        walletName={wallet.name}
        error={error}
        marks={marksOf(markets.data?.markets)}
        orders={orders.orders}
        emergency={emergency}
        canReduce={canReduce}
        positionActions={{ close: closePosition, protect: openProtect }}
        onCancel={cancel}
      />
      <CardSheets
        venue={venue}
        open={open}
        account={data}
        walletName={wallet.name}
        holdings={holdings}
        markets={markets}
        guard={guard.data}
        protectedPosition={data?.positions.find((p) => p.market === protecting)}
        onClose={() => {
          setOpen(null);
          setProtecting(null);
        }}
        handlers={{ move, transfer, place, saveGuard, protect, candles: calls.candles }}
      />
    </div>
  );
}
