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
import { GLASS } from './look.tsx';
import { ConfirmButton, FlattenNotice, GuardLine, GuardSheet } from './emergency.tsx';
import { ProtectSheet } from './exits.tsx';
import { AccountFigures, blockOf, PerpActions, VenueTitle, type Move } from './perp-account.tsx';
import { PerpHistory } from './perp-history.tsx';
import { PositionCard, type PositionActions } from './position-card.tsx';
import { OrdersList, TradeSheet, type LoadCandles } from './trade.tsx';
import { FundsGuide, MoveSheet, useAccountMoves, type FundsMove } from './venue-moves.tsx';
import { TransferSheet } from './venue-transfer.tsx';

/** How often live orders are read again while the engine works on them. */
const ORDERS_POLL_MS = 4000;
/**
 * While the perp section shows: how often the account (positions, PnL, margin) and the marks are
 * read again. The API keeps the marks 5 s, so the venue is asked at most that often for them.
 */
const LIVE_POLL_MS = 5000;
/** And the orders, also when none is live: a take profit or a stop may have filled meanwhile. */
const ORDERS_LIVE_POLL_MS = 15_000;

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
  move: (kind: FundsMove, units: string) => Promise<void>;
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
        <VenueTitle venue={venue} account={data} />
        {data && canReduce && trading ? <FlattenButton account={data} emergency={emergency} /> : null}
      </div>
      {account.error === undefined ? null : <Alert tone="error">{errorMessage(account.error)}</Alert>}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <FlattenNotice flatten={emergency.flatten} />
      {data ? <AccountFigures venue={venue} account={data} /> : null}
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
 * account on a venue that takes orders from here: its round buttons (Trade, Deposit, Withdraw,
 * Spot ↔ Perp; 3-10h), then a card with the account's figures, the guard, Flatten, and its positions
 * and orders in tabs. While it shows, the account and the marks are read again every 5 seconds, so
 * prices, PnL and the positions follow the market (3-10i). Enabling trading, depositing, withdrawing
 * and placing an order ask for the passkey; closing or protecting a position, cancelling an order,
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
  usePoll(reload, LIVE_POLL_MS, live);
  usePoll(markets.reload, LIVE_POLL_MS, live);
  usePoll(orders.reload, ORDERS_LIVE_POLL_MS, live);
  const guard = useApiData(calls.guard, calls.key('guard'));
  const [open, setOpen] = useState<Open>(null);
  /** The market of the position whose exits are being set. */
  const [protecting, setProtecting] = useState<string | null>(null);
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
