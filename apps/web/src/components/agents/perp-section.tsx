'use client';

import type {
  AgentsStatusResponse,
  FlattenView,
  LiquidationGuardBody,
  ManagedWalletView,
  PlaceOrderBody,
  PortfolioResponse,
  TradeOrderView,
  VenueAccountResponse,
  VenueMarketsResponse,
  VenueMarketView,
  VenuePositionView,
} from '@defigents/api-contract';
import { useEffect, useRef, useState, type ComponentProps, type JSX, type ReactNode } from 'react';
import { KeptSection, SwipeTabs, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Empty } from '@/components/ui.tsx';
import { alertPercent } from '@/lib/emergency.ts';
import type { TransferDirection } from '@/lib/venue-funds.ts';
import { errorMessage, withReauth, withReauthIfAsked } from '@/lib/passkeys.ts';
import { groupOrders, isLive } from '@/lib/trade.ts';
import { useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { useVenueApi, type VenueApi } from '@/lib/venue-api.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import type { CloseChoice } from './close-position.tsx';
import { AccountLine, ConfirmButton, FlattenNotice, GuardBadge, GuardSheet } from './emergency.tsx';
import { ExitsSheet, type ExitActions } from './exits-sheet.tsx';
import { OrdersList, type OrderActions } from './orders-list.tsx';
import { AccountFigures, blockOf, PerpActions, VenueTitle, type Move, type OwnMoney } from './perp-account.tsx';
import { PerpHistory } from './perp-history.tsx';
import { PositionsTable, type PositionActions } from './position-row.tsx';
import { TradeSheet } from './trade.tsx';
import { FundsGuide, MoveSheet, useAccountMoves, type FundsMove } from './venue-moves.tsx';
import { TransferSheet } from './venue-transfer.tsx';

/** How often live orders are read again while the engine works on them. */
const ORDERS_POLL_MS = 4000;
/** And while the perp section shows, also when none is live: a take profit or a stop may have filled meanwhile. */
const ORDERS_LIVE_POLL_MS = 15_000;

const NO_ORDERS: readonly TradeOrderView[] = [];

/** The venue's markets by id, with the price of each now. */
type Markets = ReadonlyMap<string, VenueMarketView>;

/** What the page knows of the emergencies: the guard, the flatten, and what Flatten would end. */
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
function FlattenLine({
  venue,
  account,
  emergency,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse; emergency: Emergency }>): JSX.Element | null {
  const busy = emergency.flatten?.status === 'open';
  if (busy || (account.positions.length === 0 && emergency.liveOrders === 0)) return null;
  return (
    <AccountLine
      name="Flatten"
      text={`Cancels every order and closes every position on ${venue.name} at the market. The wallet stays as it is.`}
    >
      <ConfirmButton label="Flatten" confirm="Close everything?" onConfirm={emergency.onFlatten} />
    </AccountLine>
  );
}

/** Flatten, for an account that trades. */
function Commands({
  venue,
  account,
  canReduce,
  emergency,
}: Readonly<{
  venue: PerpVenue;
  account: VenueAccountResponse | undefined;
  canReduce: boolean;
  emergency: Emergency;
}>): JSX.Element | null {
  if (account?.trading !== 'enabled' || !canReduce) return null;
  return (
    <div className="mt-6 divide-y divide-line border-y border-line empty:hidden">
      <FlattenLine venue={venue} account={account} emergency={emergency} />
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
  markets,
  orders,
  emergency,
  commands,
  positionActions,
  orderActions,
}: Readonly<{
  calls: VenueApi;
  account: VenueAccountResponse | undefined;
  markets: Markets;
  orders: readonly TradeOrderView[] | undefined;
  emergency: Emergency;
  /** Flatten, right under what is open: positions or orders. */
  commands: ReactNode;
  positionActions: PositionActions | undefined;
  orderActions: OrderActions | undefined;
}>): JSX.Element {
  const [tab, setTab] = useState<PerpTab>('positions');
  const visited = useVisited(tab, PERP_TAB_KEYS);
  const loading = <p className="text-sm text-mute">Loading…</p>;
  return (
    <SwipeTabs label="Perp" options={perpTabs(account, liveRows(orders))} value={tab} onChange={setTab}>
      <KeptSection shown={tab === 'positions'} visited={visited.has('positions')}>
        {account ? null : loading}
        {account?.positions.length === 0 ? <Empty>No open positions.</Empty> : null}
        {account && account.positions.length > 0 ? (
          <PositionsTable
            positions={account.positions}
            markets={markets}
            orders={orders ?? []}
            alertAt={(position) => alertPercent(emergency.guard, position)}
            actions={positionActions}
          />
        ) : null}
        {commands}
      </KeptSection>
      <KeptSection shown={tab === 'orders'} visited={visited.has('orders')}>
        {orders ? <OrdersList orders={orders} actions={orderActions} /> : loading}
        {commands}
      </KeptSection>
      <KeptSection shown={tab === 'history'} visited={visited.has('history')}>
        <PerpHistory calls={calls} openPositions={account?.positions.length} />
      </KeptSection>
    </SwipeTabs>
  );
}

function byId(markets: readonly VenueMarketView[] | undefined): Markets {
  return new Map((markets ?? []).map((m) => [m.market, m]));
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
  move: (kind: FundsMove, units: string) => Promise<void>;
  transfer: (direction: TransferDirection, units: string) => Promise<void>;
  saveGuard: (body: LiquidationGuardBody) => Promise<void>;
  exits: ExitActions;
}

/** The account's sheets, but for that of a new order: one open at a time. */
function CardSheets({
  venue,
  open,
  account,
  walletName,
  holdings,
  markets,
  guard,
  orders,
  exitsOf: position,
  onClose,
  handlers,
}: Readonly<{
  venue: PerpVenue;
  open: Open;
  account: VenueAccountResponse | undefined;
  holdings: PortfolioResponse['assets'] | undefined;
  walletName: string;
  markets: Markets;
  guard: LiquidationGuardBody | undefined;
  orders: readonly TradeOrderView[] | undefined;
  /** The position whose take profits and stops are shown. */
  exitsOf: VenuePositionView | undefined;
  onClose: () => void;
  handlers: SheetHandlers;
}>): JSX.Element | null {
  if (position) {
    return (
      <ExitsSheet
        venue={venue}
        position={position}
        market={markets.get(position.market)}
        orders={orders ?? []}
        onClose={onClose}
        actions={handlers.exits}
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
    return <GuardSheet venue={venue} guard={guard} onClose={onClose} onSave={handlers.saveGuard} />;
  }
  return null;
}

/** The ticket of a new order, once the account and the markets are read: Trade waits for both. */
function NewOrder({
  account,
  markets,
  ...rest
}: Omit<ComponentProps<typeof TradeSheet>, 'markets' | 'stale' | 'free' | 'positions'> &
  Readonly<{
    account: VenueAccountResponse | undefined;
    markets: ApiData<VenueMarketsResponse>;
  }>): JSX.Element | null {
  if (account === undefined || markets.data === undefined) return null;
  return (
    <TradeSheet
      {...rest}
      markets={markets.data}
      stale={markets.error !== undefined}
      free={account.withdrawable}
      positions={account.positions}
    />
  );
}

/** Why there is no Trade, when the markets were never read. */
function MarketsProblem({ markets }: Readonly<{ markets: ApiData<VenueMarketsResponse> }>): JSX.Element | null {
  if (markets.data !== undefined || markets.error === undefined) return null;
  return <Alert tone="error">{errorMessage(markets.error)}</Alert>;
}

/**
 * The account on the exchange: the list that picks it, whether it trades and is guarded, its figures and its buttons.
 * On a computer the buttons end the first line; on a phone they come after the figures.
 */
function AccountHeader({
  venue,
  account,
  picker,
  emergency,
  children,
}: Readonly<{
  venue: PerpVenue;
  account: VenueAccountResponse | undefined;
  picker: ReactNode;
  emergency: Emergency;
  children: ReactNode;
}>): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-5">
      {picker}
      <VenueTitle venue={venue} account={account} />
      {account?.trading === 'enabled' ? <GuardBadge guard={emergency.guard} onEdit={emergency.onEditGuard} /> : null}
      {account ? (
        <div className="order-last basis-full max-nav:order-none">
          <AccountFigures venue={venue} account={account} />
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** What went wrong with the account or its markets, a flatten under way, then what it lacks (the children). */
function AccountNotices({
  account,
  markets,
  error,
  flatten,
  children,
}: Readonly<{
  account: ApiData<VenueAccountResponse>;
  markets: ApiData<VenueMarketsResponse>;
  error: string | null;
  flatten: FlattenView | null | undefined;
  children: ReactNode;
}>): JSX.Element {
  return (
    <div className="space-y-4 empty:hidden">
      {account.error === undefined ? null : <Alert tone="error">{errorMessage(account.error)}</Alert>}
      <MarketsProblem markets={markets} />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <FlattenNotice flatten={flatten} />
      {children}
    </div>
  );
}

/**
 * The perp section of a managed wallet's page (Agents 3-5 to 3-7, laid out again in 3-10d and for the
 * new look), for its account on a venue: its figures and buttons (Trade, Deposit, Withdraw,
 * Spot ↔ Perp; 3-10h), its positions and orders in tabs, and Flatten. The chart of a market
 * is only behind Trade, with the order ticket. While it
 * shows, the account and the marks are read again every few seconds (`PerpVenue.pollMs`), so prices,
 * PnL and the positions follow the market (3-10i). Enabling trading, depositing, withdrawing
 * and placing an order ask for the passkey; closing a position, setting its exits, moving or cancelling them,
 * Flatten and moving USDC between spot and perp do not. Deposits and withdrawals show up among the
 * wallet's sends. The account itself is read by the page, which shows its value in the hero.
 */
export function PerpSection({
  tenantId,
  venue,
  wallet,
  status,
  account,
  live,
  holdings,
  own,
  picker,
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
  /** Where money goes in and out with sheets of the caller's. */
  own?: OwnMoney;
  /** The list of the exchanges, which opens the account's first line. */
  picker: ReactNode;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): JSX.Element {
  const calls = useVenueApi(tenantId, wallet.id, venue.slug);
  const markets = useApiData(calls.markets, calls.key('markets'));
  const reload = account.reload;
  const orders = useOrders(calls, reload);
  usePoll(reload, venue.pollMs, live);
  usePoll(markets.reload, venue.pollMs, live);
  usePoll(orders.reload, ORDERS_LIVE_POLL_MS, live);
  const guard = useApiData(calls.guard, calls.key('guard'));
  const [open, setOpen] = useState<Open>(null);
  /** The market of the position whose take profits and stops are shown. */
  const [exitsMarket, setExitsMarket] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enabling, enable, move } = useAccountMoves({
    calls,
    reload,
    onError: setError,
    onMoved: () => {
      setOpen(null);
      onMoved();
    },
  });
  const transfer = async (direction: TransferDirection, units: string): Promise<void> => {
    await calls.move({ amount: units, direction });
    setOpen(null);
    await reload();
  };
  const place = async (body: PlaceOrderBody): Promise<void> => {
    await withReauth(() => calls.place(body));
    setOpen(null);
    await orders.reload();
  };
  const closePosition = async (market: string, choice: CloseChoice): Promise<void> => {
    await calls.close({ market, ...choice });
    await orders.reload();
  };
  const openExits = (market: string): void => {
    setExitsMarket(market);
    void markets.reload();
  };
  const cancel = async (orderId: string): Promise<void> => {
    await calls.cancel(orderId);
    await orders.reload();
  };
  const reprice = async (orderId: string, price: string): Promise<void> => {
    await calls.reprice(orderId, price);
    await orders.reload();
  };
  const exits: ExitActions = {
    add: async (body) => {
      await calls.protect(body);
      await orders.reload();
    },
    move: reprice,
    remove: cancel,
  };
  const orderActions: OrderActions = {
    cancel,
    // An entry opens a position: it asks for the passkey, as placing it did.
    move: (order, price) => (order.reduceOnly ? reprice(order.id, price) : withReauth(() => reprice(order.id, price))),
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
  const close = (): void => {
    setOpen(null);
    setExitsMarket(null);
  };
  const openTrade = (): void => {
    setOpen('trade');
    // Left over when a position closed with its sheet open: it must not come back with a new one.
    setExitsMarket(null);
    void markets.reload();
  };
  const data = account.data;
  const canReduce = blockOf('reduce', wallet, status) === undefined;
  const trading = data?.trading === 'enabled';
  const listed = byId(markets.data?.markets);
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
    <div className="space-y-6">
      <AccountHeader venue={venue} account={data} picker={picker} emergency={emergency}>
        <PerpActions
          venue={venue}
          account={data}
          wallet={wallet}
          status={status}
          own={own}
          actions={{
            busy: enabling,
            marketsRead: markets.data !== undefined,
            onEnable: enable,
            onTrade: openTrade,
            onOpen: setOpen,
          }}
        />
      </AccountHeader>
      <AccountNotices account={account} markets={markets} error={error} flatten={emergency.flatten}>
        {data && own === undefined ? <FundsGuide venue={venue} account={data} walletName={wallet.name} /> : null}
        {own?.notes}
      </AccountNotices>
      <PerpTabs
        calls={calls}
        account={data}
        markets={listed}
        orders={orders.orders}
        emergency={emergency}
        commands={<Commands venue={venue} account={data} canReduce={canReduce} emergency={emergency} />}
        positionActions={
          canReduce && trading ? { close: closePosition, exits: openExits, limits: venue.bookLimits } : undefined
        }
        orderActions={canReduce ? orderActions : undefined}
      />
      <CardSheets
        venue={venue}
        open={open}
        account={data}
        walletName={wallet.name}
        holdings={holdings}
        markets={listed}
        guard={guard.data}
        orders={orders.orders}
        exitsOf={data?.positions.find((position) => position.market === exitsMarket)}
        onClose={close}
        handlers={{ move, transfer, saveGuard, exits }}
      />
      {open === 'trade' ? (
        <NewOrder
          venue={venue}
          account={data}
          markets={markets}
          orders={orders.orders ?? NO_ORDERS}
          loadCandles={calls.candles}
          blocked={blockOf('trading', wallet, status)}
          onClose={close}
          onPlace={place}
        />
      ) : null}
    </div>
  );
}
