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
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { KeptSection, SwipeTabs, useVisited } from '@/components/swipe-sections.tsx';
import { Alert, Badge, Button, cn, Field } from '@/components/ui.tsx';
import { toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { alertPercent } from '@/lib/emergency.ts';
import { depositProblem, idleSpot, withdrawProblem, type TransferDirection } from '@/lib/venue-funds.ts';
import { errorMessage, withReauth, withReauthIfAsked } from '@/lib/passkeys.ts';
import { groupOrders, isLive } from '@/lib/trade.ts';
import { cacheKey, useApiData, type ApiData } from '@/lib/use-api-data.ts';
import { ActionButton, DepositIcon, GLASS, MoreIcon, TradeIcon, WithdrawIcon } from './look.tsx';
import { ConfirmButton, FlattenNotice, GuardLine, GuardSheet } from './emergency.tsx';
import { ProtectSheet } from './exits.tsx';
import { PerpHistory } from './perp-history.tsx';
import { PositionCard, type PositionActions } from './position-card.tsx';
import { OrdersList, TradeSheet, type LoadCandles } from './trade.tsx';
import { TransferSheet } from './venue-transfer.tsx';

/** USDC on Hyperliquid and on Arbitrum. */
const USDC_DECIMALS = 6;
const FAUCET = 'https://app.hyperliquid-testnet.xyz/drip';
/** How often live orders are read again while the engine works on them. */
const ORDERS_POLL_MS = 4000;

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
  if (account.trading === 'enabled') return <Badge tone="good">Trading on</Badge>;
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
  account: VenueAccountResponse,
  holdings: PortfolioResponse['assets'] | undefined,
): string | null {
  if (move === 'withdraw') return withdrawProblem(units, account);
  return account.deposit ? depositProblem(units, account.deposit, holdings) : null;
}

/** One amount of USDC to move, with the venue's rules written next to it. */
function MoveSheet({
  move,
  account,
  walletName,
  holdings,
  onClose,
  onMove,
}: Readonly<{
  move: Move;
  account: VenueAccountResponse;
  walletName: string;
  /** What the wallet holds on chain: a deposit needs its USDC and ETH on Arbitrum. */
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
  const short = units === null ? null : moveProblem(move, BigInt(units), account, holdings);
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
    <Sheet open onClose={onClose} title={deposit ? 'Deposit to Hyperliquid' : 'Withdraw from Hyperliquid'}>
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
              ? `USDC on Arbitrum from ${walletName}, at least 5: the venue's bridge keeps smaller deposits.`
              : `Up to ${formatUsd(account.withdrawable)}, back to ${walletName} on Arbitrum. The venue keeps 1 USDC.`
          }
        />
        {tooSmall ? <Alert tone="warning">Hyperliquid loses deposits under 5 USDC.</Alert> : null}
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

/** What the account needs before it can trade: USDC on Hyperliquid, brought from Arbitrum. */
function FundsGuide({
  account,
  walletName,
}: Readonly<{ account: VenueAccountResponse; walletName: string }>): JSX.Element | null {
  if (idleSpot(account)) {
    return (
      <Alert tone="info">
        {formatUsd(account.spotUsdc)} of USDC is on the spot balance: orders use the perp balance only. Move it with
        &quot;Spot ↔ Perp&quot; under More.
      </Alert>
    );
  }
  if (account.network !== 'mainnet' || Number(account.equity) > 0) return null;
  return (
    <Alert tone="info">
      To trade, this account needs USDC. Deposit it from {walletName} on Arbitrum: the wallet needs the USDC there and a
      little ETH on Arbitrum to pay the deposit&apos;s network fee. Trading on Hyperliquid itself costs no gas.
      {account.trading === 'enabled'
        ? ''
        : ' Deposit first: Hyperliquid enables trading only on an account that holds funds.'}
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
 * The perp section's round buttons, under the hero: Trade (or Enable trading first), Deposit and
 * Withdraw, and More with moving USDC between spot and perp and the liquidation guard.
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
  const enabled = account?.trading === 'enabled';
  return (
    <div className="flex justify-center gap-6">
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
        label="More"
        icon={<MoreIcon />}
        disabled={account === undefined}
        onClick={() => {
          actions.onOpen('more');
        }}
      />
    </div>
  );
}

/** More, for the perp account: moving USDC between its two sides, the guard, and the trading key. */
function PerpMoreSheet({
  account,
  wallet,
  status,
  onOpen,
  onClose,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  onOpen: (open: Exclude<Open, null>) => void;
  onClose: () => void;
}>): JSX.Element {
  const transferBlock = blockOf('transfer', wallet, status);
  const nothingToMove = !idleSpot(account) && Number(account.withdrawable) <= 0;
  const row =
    'flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-left text-sm transition hover:border-white/20 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <Sheet open onClose={onClose} title="Hyperliquid">
      <div className="space-y-2">
        <button
          type="button"
          className={row}
          disabled={transferBlock !== undefined || nothingToMove}
          title={transferBlock}
          onClick={() => {
            onOpen('transfer');
          }}
        >
          <span className="text-zinc-100">Spot ↔ Perp</span>
          <span className="text-right text-xs text-zinc-500">Move USDC between the two balances</span>
        </button>
        {status.canManage && account.trading === 'enabled' ? (
          <button
            type="button"
            className={row}
            onClick={() => {
              onOpen('guard');
            }}
          >
            <span className="text-zinc-100">Liquidation guard</span>
            <span className="text-right text-xs text-zinc-500">When to warn and when to reduce</span>
          </button>
        ) : null}
        <div className="space-y-2 pt-2 text-xs text-zinc-500">
          {account.trading === 'enabled' && account.tradingKeyExpiresAt ? (
            <p>
              The trading key is valid until {formatDate(account.tradingKeyExpiresAt)}. It can place orders, never
              withdraw.
            </p>
          ) : null}
          {account.network === 'testnet' ? (
            <p>
              Testnet: fake USDC. Fund this account from the{' '}
              <a href={FAUCET} target="_blank" rel="noreferrer" className="underline">
                faucet
              </a>{' '}
              (it asks for an address that used the mainnet).
            </p>
          ) : null}
        </div>
      </div>
    </Sheet>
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
  tenantId,
  walletId,
  account,
  marks,
  orders,
  emergency,
  positionActions,
  canCancel,
  onCancel,
}: Readonly<{
  tenantId: string;
  walletId: string;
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
        <PerpHistory tenantId={tenantId} walletId={walletId} openPositions={account?.positions.length} />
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
  tenantId: string,
  walletId: string,
  onSettled: () => Promise<void>,
): {
  orders: readonly TradeOrderView[] | undefined;
  flatten: FlattenView | null | undefined;
  live: number;
  reload: () => Promise<void>;
} {
  const load = useCallback(() => api.hyperliquidOrders(tenantId, walletId), [tenantId, walletId]);
  const data = useApiData(load, cacheKey('hyperliquid-orders', tenantId, walletId));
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

type Open = Move | 'trade' | 'guard' | 'more' | null;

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
  open,
  account,
  walletName,
  holdings,
  markets,
  guard,
  protectedPosition,
  onClose,
  handlers,
  more,
}: Readonly<{
  open: Open;
  account: VenueAccountResponse | undefined;
  holdings: PortfolioResponse['assets'] | undefined;
  walletName: string;
  markets: { data?: VenueMarketsResponse | undefined; error?: unknown };
  guard: LiquidationGuardBody | undefined;
  protectedPosition: VenuePositionView | undefined;
  onClose: () => void;
  handlers: SheetHandlers;
  /** The More sheet, drawn by the card that knows the wallet. */
  more: (account: VenueAccountResponse) => JSX.Element;
}>): JSX.Element | null {
  if (protectedPosition) {
    return (
      <ProtectSheet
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
        account={account}
        walletName={walletName}
        holdings={holdings}
        onClose={onClose}
        onMove={(units) => handlers.move(open, units)}
      />
    );
  }
  if (account && open === 'transfer') {
    return <TransferSheet account={account} onClose={onClose} onTransfer={handlers.transfer} />;
  }
  if (account && open === 'more') return more(account);
  if (open === 'guard' && guard) return <GuardSheet guard={guard} onClose={onClose} onSave={handlers.saveGuard} />;
  if (open !== 'trade') return null;
  if (markets.data) {
    return (
      <TradeSheet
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
  tenantId,
  walletId,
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
  tenantId: string;
  walletId: string;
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
          Hyperliquid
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
      {data ? <FundsGuide account={data} walletName={walletName} /> : null}
      <PerpTabs
        tenantId={tenantId}
        walletId={walletId}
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
 * The perp section of a managed wallet's page (Agents 3-5 to 3-7, laid out again in 3-10d): its
 * round buttons (Trade, Deposit, Withdraw, More), then a card with the account's figures, the guard,
 * Flatten, and its positions and orders in tabs. Enabling trading, depositing, withdrawing and
 * placing an order ask for the passkey; closing or protecting a position, cancelling an order,
 * Flatten and moving USDC between spot and perp do not. Deposits and withdrawals show up among the
 * wallet's sends. The account itself is read by the page, which shows its value in the hero.
 */
export function PerpSection({
  tenantId,
  wallet,
  status,
  account,
  holdings,
  onMoved,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  account: ApiData<VenueAccountResponse>;
  /** What the wallet holds on chain (its portfolio): a deposit is checked against it. */
  holdings: PortfolioResponse['assets'] | undefined;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): JSX.Element {
  const loadMarkets = useCallback(() => api.hyperliquidMarkets(tenantId, wallet.id), [tenantId, wallet.id]);
  const markets = useApiData(loadMarkets, cacheKey('hyperliquid-markets', tenantId, wallet.id));
  const reload = account.reload;
  const orders = useOrders(tenantId, wallet.id, reload);
  const loadGuard = useCallback(() => api.hyperliquidGuard(tenantId, wallet.id), [tenantId, wallet.id]);
  const guard = useApiData(loadGuard, cacheKey('hyperliquid-guard', tenantId, wallet.id));
  const [open, setOpen] = useState<Open>(null);
  /** The market of the position whose exits are being set. */
  const [protecting, setProtecting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enable = (): void => {
    setBusy(true);
    setError(null);
    withReauth(() => api.enableHyperliquidTrading(tenantId, wallet.id))
      .then(() => reload())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const transfer = async (direction: TransferDirection, units: string): Promise<void> => {
    await api.moveOnHyperliquid(tenantId, wallet.id, { amount: units, direction });
    setOpen(null);
    await reload();
  };
  const move = async (kind: Exclude<Move, 'transfer'>, units: string): Promise<void> => {
    const call =
      kind === 'deposit'
        ? () => api.depositToHyperliquid(tenantId, wallet.id, units)
        : () => api.withdrawFromHyperliquid(tenantId, wallet.id, units);
    await withReauth(call);
    setOpen(null);
    onMoved();
    await reload();
  };
  const place = async (body: PlaceOrderBody): Promise<void> => {
    await withReauth(() => api.placeHyperliquidOrder(tenantId, wallet.id, body));
    setOpen(null);
    await orders.reload();
  };
  const closePosition = async (market: string): Promise<void> => {
    setError(null);
    try {
      await api.closeHyperliquidPosition(tenantId, wallet.id, market);
      await orders.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  const protect = async (body: ProtectPositionBody): Promise<void> => {
    await api.protectHyperliquidPosition(tenantId, wallet.id, body);
    setProtecting(null);
    await orders.reload();
  };
  const openProtect = (market: string): void => {
    setProtecting(market);
    void markets.reload();
  };
  const cancel = async (orderId: string): Promise<void> => {
    await api.cancelHyperliquidOrder(tenantId, wallet.id, orderId);
    await orders.reload();
  };
  const flatten = async (): Promise<void> => {
    setError(null);
    try {
      await api.flattenHyperliquid(tenantId, wallet.id);
      await orders.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  };
  const saveGuard = async (body: LiquidationGuardBody): Promise<void> => {
    await withReauthIfAsked(() => api.setHyperliquidGuard(tenantId, wallet.id, body));
    setOpen(null);
    await guard.reload();
  };
  const candles = useCallback<LoadCandles>(
    (market, range) => api.hyperliquidCandles(tenantId, wallet.id, market, range),
    [tenantId, wallet.id],
  );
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
        tenantId={tenantId}
        walletId={wallet.id}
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
        handlers={{ move, transfer, place, saveGuard, protect, candles }}
        more={(known) => (
          <PerpMoreSheet
            account={known}
            wallet={wallet}
            status={status}
            onOpen={setOpen}
            onClose={() => {
              setOpen(null);
            }}
          />
        )}
      />
    </div>
  );
}
