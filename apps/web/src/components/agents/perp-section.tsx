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
import { useEffect, useRef, useState, type JSX } from 'react';
import { KeptSection, SwipeTabs, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, cn } from '@/components/ui.tsx';
import { alertPercent } from '@/lib/emergency.ts';
import type { TransferDirection } from '@/lib/venue-funds.ts';
import { errorMessage, withReauth, withReauthIfAsked } from '@/lib/passkeys.ts';
import { groupOrders, isLive } from '@/lib/trade.ts';
import { useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { useVenueApi, type VenueApi } from '@/lib/venue-api.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import type { CloseChoice } from './close-position.tsx';
import { GLASS } from './look.tsx';
import { ConfirmButton, FlattenNotice, GuardLine, GuardSheet } from './emergency.tsx';
import { ExitsSheet, type ExitActions } from './exits-sheet.tsx';
import { OrdersList, type OrderActions } from './orders-list.tsx';
import { AccountFigures, blockOf, PerpActions, TradingKeyLine, VenueTitle, type Move } from './perp-account.tsx';
import { PerpHistory } from './perp-history.tsx';
import { PositionCard, type PositionActions } from './position-card.tsx';
import { TradeSheet, type LoadCandles } from './trade.tsx';
import { FundsGuide, MoveSheet, useAccountMoves, type FundsMove } from './venue-moves.tsx';
import { TransferSheet } from './venue-transfer.tsx';

/** How often live orders are read again while the engine works on them. */
const ORDERS_POLL_MS = 4000;
/** And while the perp section shows, also when none is live: a take profit or a stop may have filled meanwhile. */
const ORDERS_LIVE_POLL_MS = 15_000;

/** The venue's markets by id, with the price of each now. */
type Markets = ReadonlyMap<string, VenueMarketView>;

function Positions({
  account,
  markets,
  orders,
  guard,
  actions,
}: Readonly<{
  account: VenueAccountResponse;
  markets: Markets;
  orders: readonly TradeOrderView[];
  guard: LiquidationGuardBody | undefined;
  actions: PositionActions | undefined;
}>): JSX.Element {
  if (account.positions.length === 0) return <p className="text-sm text-zinc-500">No open positions.</p>;
  return (
    <ul className="space-y-2">
      {account.positions.map((p) => (
        <PositionCard
          key={p.market}
          position={p}
          market={markets.get(p.market)}
          orders={orders}
          alertAt={alertPercent(guard, p)}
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
  positionActions,
  orderActions,
}: Readonly<{
  calls: VenueApi;
  account: VenueAccountResponse | undefined;
  markets: Markets;
  orders: readonly TradeOrderView[] | undefined;
  emergency: Emergency;
  positionActions: PositionActions | undefined;
  orderActions: OrderActions | undefined;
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
            markets={markets}
            orders={orders ?? []}
            guard={emergency.guard}
            actions={positionActions}
          />
        ) : (
          loading
        )}
      </KeptSection>
      <KeptSection shown={tab === 'orders'} visited={visited.has('orders')}>
        {orders ? <OrdersList orders={orders} actions={orderActions} /> : loading}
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
  place: (body: PlaceOrderBody) => Promise<void>;
  saveGuard: (body: LiquidationGuardBody) => Promise<void>;
  exits: ExitActions;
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
  markets: { data?: VenueMarketsResponse | undefined; error?: unknown };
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
        market={markets.data?.markets.find((m) => m.market === position.market)}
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
  if (open !== 'trade') return null;
  if (markets.data) {
    return (
      <TradeSheet
        venue={venue}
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
  markets,
  orders,
  emergency,
  canReduce,
  onDisable,
  positionActions,
  orderActions,
}: Readonly<{
  venue: PerpVenue;
  calls: VenueApi;
  account: ApiData<VenueAccountResponse>;
  walletName: string;
  error: string | null;
  markets: Markets;
  orders: readonly TradeOrderView[] | undefined;
  emergency: Emergency;
  /** Closing, setting exits, moving and cancelling orders are allowed (also while paused). */
  canReduce: boolean;
  /** Takes the trading key away. */
  onDisable: () => Promise<void>;
  positionActions: PositionActions;
  orderActions: OrderActions;
}>): JSX.Element {
  const data = account.data;
  const trading = data?.trading === 'enabled';
  return (
    <section className={cn(GLASS, 'space-y-4 p-4 sm:p-6')}>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <VenueTitle venue={venue} account={data} />
        {data && canReduce && trading ? <FlattenButton account={data} emergency={emergency} /> : null}
      </div>
      {account.error === undefined ? null : <Alert tone="error">{errorMessage(account.error)}</Alert>}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <FlattenNotice flatten={emergency.flatten} />
      {data ? <AccountFigures venue={venue} account={data} /> : null}
      {trading ? (
        <GuardLine guard={emergency.guard} whole={venue.wholePositions} onEdit={emergency.onEditGuard} />
      ) : null}
      {data ? <FundsGuide venue={venue} account={data} walletName={walletName} /> : null}
      {data && trading && canReduce && venue.keyRemovable ? (
        <TradingKeyLine venue={venue} account={data} onDisable={onDisable} />
      ) : null}
      <PerpTabs
        calls={calls}
        account={data}
        markets={markets}
        orders={orders}
        emergency={emergency}
        positionActions={canReduce && trading ? positionActions : undefined}
        orderActions={canReduce ? orderActions : undefined}
      />
    </section>
  );
}

/**
 * The perp section of a managed wallet's page (Agents 3-5 to 3-7, laid out again in 3-10d), for its
 * account on a venue: its round buttons (Trade, Deposit, Withdraw, Spot ↔ Perp; 3-10h), then a card
 * with the account's figures, the guard, Flatten, and its positions and orders in tabs. While it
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
  usePoll(reload, venue.pollMs, live);
  usePoll(markets.reload, venue.pollMs, live);
  usePoll(orders.reload, ORDERS_LIVE_POLL_MS, live);
  const guard = useApiData(calls.guard, calls.key('guard'));
  const [open, setOpen] = useState<Open>(null);
  /** The market of the position whose take profits and stops are shown. */
  const [exitsMarket, setExitsMarket] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { enabling, enable, disable, move } = useAccountMoves({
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
  const openTrade = (): void => {
    setOpen('trade');
    // Left over when a position closed with its sheet open: it must not come back with a new one.
    setExitsMarket(null);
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
        venue={venue}
        account={data}
        wallet={wallet}
        status={status}
        actions={{ busy: enabling, onEnable: enable, onTrade: openTrade, onOpen: setOpen }}
      />
      <PerpCard
        venue={venue}
        calls={calls}
        account={account}
        walletName={wallet.name}
        error={error}
        markets={byId(markets.data?.markets)}
        orders={orders.orders}
        emergency={emergency}
        canReduce={canReduce}
        onDisable={disable}
        positionActions={{ close: closePosition, exits: openExits, whole: venue.wholePositions }}
        orderActions={orderActions}
      />
      <CardSheets
        venue={venue}
        open={open}
        account={data}
        walletName={wallet.name}
        holdings={holdings}
        markets={markets}
        guard={guard.data}
        orders={orders.orders}
        exitsOf={data?.positions.find((p) => p.market === exitsMarket)}
        onClose={() => {
          setOpen(null);
          setExitsMarket(null);
        }}
        handlers={{ move, transfer, place, saveGuard, exits, candles: calls.candles }}
      />
    </div>
  );
}
