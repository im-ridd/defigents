'use client';

import type {
  AgentsStatusResponse,
  FlattenView,
  LiquidationGuardBody,
  ManagedWalletView,
  PlaceOrderBody,
  ProtectPositionBody,
  TradeOrderView,
  VenueAccountResponse,
  VenueMarketsResponse,
  VenueMarketView,
  VenuePositionView,
} from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, cn, Field } from '@/components/ui.tsx';
import { toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { alertPercent } from '@/lib/emergency.ts';
import { idleSpot, type TransferDirection } from '@/lib/venue-funds.ts';
import { errorMessage, withReauth, withReauthIfAsked } from '@/lib/passkeys.ts';
import { totalPnl } from '@/lib/position.ts';
import { isLive } from '@/lib/trade.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { GLASS } from './look.tsx';
import { ConfirmButton, FlattenNotice, GuardLine, GuardSheet } from './emergency.tsx';
import { ProtectSheet } from './exits.tsx';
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
      <p className="mt-0.5 font-medium text-zinc-100 tabular-nums">{value}</p>
    </div>
  );
}

/** One amount of USDC to move, with the venue's rules written next to it. */
function MoveSheet({
  move,
  account,
  walletName,
  onClose,
  onMove,
}: Readonly<{
  move: Move;
  account: VenueAccountResponse;
  walletName: string;
  onClose: () => void;
  onMove: (units: string) => Promise<void>;
}>): JSX.Element {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const units = toBaseUnits(typed, USDC_DECIMALS);
  const minimum = move === 'deposit' && account.deposit ? BigInt(account.deposit.minimum) : 1n;
  const tooSmall = units !== null && BigInt(units) < minimum;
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
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button className="w-full" busy={busy} disabled={units === null || tooSmall} onClick={submit}>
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
        &quot;Spot ↔ Perp&quot;.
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
}

/** Trade (or Enable trading first) and Flatten, at the top of the section. */
function TradeRow({
  account,
  wallet,
  status,
  actions,
  emergency,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  actions: AccountActions;
  emergency: Emergency;
}>): JSX.Element {
  const tradingBlock = blockOf('trading', wallet, status);
  const enabled = account.trading === 'enabled';
  const canReduce = blockOf('reduce', wallet, status) === undefined && enabled;
  return (
    <div className="flex items-center justify-between gap-2">
      {enabled ? (
        <Button className="flex-1" disabled={tradingBlock !== undefined} title={tradingBlock} onClick={actions.onTrade}>
          Trade
        </Button>
      ) : (
        <Button
          className="flex-1"
          busy={actions.busy}
          disabled={tradingBlock !== undefined}
          title={tradingBlock}
          onClick={actions.onEnable}
        >
          Enable trading
        </Button>
      )}
      {canReduce ? <FlattenButton account={account} emergency={emergency} /> : null}
    </div>
  );
}

/** Moving USDC: in from the wallet, out to it, and between the spot and perp balances. */
function MoveRow({
  account,
  wallet,
  status,
  onOpen,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  onOpen: (move: Move) => void;
}>): JSX.Element {
  const depositBlock = blockOf('deposit', wallet, status);
  const withdrawBlock = blockOf('withdraw', wallet, status);
  const transferBlock = blockOf('transfer', wallet, status);
  return (
    <div className="flex flex-wrap gap-2">
      {account.deposit ? (
        <Button
          variant="secondary"
          disabled={depositBlock !== undefined}
          title={depositBlock}
          onClick={() => {
            onOpen('deposit');
          }}
        >
          Deposit
        </Button>
      ) : null}
      <Button
        variant="secondary"
        disabled={withdrawBlock !== undefined || Number(account.withdrawable) <= 0}
        title={withdrawBlock}
        onClick={() => {
          onOpen('withdraw');
        }}
      >
        Withdraw
      </Button>
      <Button
        variant="secondary"
        disabled={transferBlock !== undefined || (!idleSpot(account) && Number(account.withdrawable) <= 0)}
        title={transferBlock}
        onClick={() => {
          onOpen('transfer');
        }}
      >
        Spot ↔ Perp
      </Button>
    </div>
  );
}

/** The account in figures: its value and open PnL first, then what is free, in use and on spot. */
function AccountFigures({ account }: Readonly<{ account: VenueAccountResponse }>): JSX.Element {
  const pnl = totalPnl(account.positions);
  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs text-zinc-400">Account value</p>
          <p className="text-2xl font-semibold text-zinc-50 tabular-nums">{formatUsd(account.equity)}</p>
        </div>
        {account.positions.length > 0 ? (
          <div className="text-right">
            <p className="text-xs text-zinc-400">Open PnL</p>
            <p
              className={cn(
                'font-semibold tabular-nums',
                pnl > 0 && 'text-emerald-300',
                pnl < 0 && 'text-red-300',
                pnl === 0 && 'text-zinc-200',
              )}
            >
              {pnl > 0 ? '+' : ''}
              {formatUsd(String(pnl))}
            </p>
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Figure label="Free" value={formatUsd(account.withdrawable)} />
        <Figure label="Margin used" value={formatUsd(account.marginUsed)} />
        <Figure label="Spot USDC" value={formatUsd(account.spotUsdc)} />
      </div>
    </div>
  );
}

function AccountBody({
  account,
  wallet,
  status,
  marks,
  orders,
  actions,
  positionActions,
  emergency,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  marks: ReadonlyMap<string, string | null>;
  orders: readonly TradeOrderView[];
  actions: AccountActions;
  positionActions: PositionActions;
  emergency: Emergency;
}>): JSX.Element {
  const canReduce = blockOf('reduce', wallet, status) === undefined && account.trading === 'enabled';
  return (
    <>
      <FlattenNotice flatten={emergency.flatten} />
      <AccountFigures account={account} />
      {account.trading === 'enabled' ? <GuardLine guard={emergency.guard} onEdit={emergency.onEditGuard} /> : null}
      <TradeRow account={account} wallet={wallet} status={status} actions={actions} emergency={emergency} />
      <FundsGuide account={account} walletName={wallet.name} />
      <div className="space-y-2">
        <h3 className="text-sm font-medium text-zinc-300">
          Positions{account.positions.length > 0 ? ` (${String(account.positions.length)})` : ''}
        </h3>
        <Positions
          account={account}
          marks={marks}
          orders={orders}
          alertAt={alertPercent(emergency.guard)}
          actions={canReduce ? positionActions : undefined}
        />
      </div>
    </>
  );
}

/** Under the orders: moving USDC, and what the trading key may do. */
function AccountFooter({
  account,
  wallet,
  status,
  onOpen,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  onOpen: (move: Move) => void;
}>): JSX.Element {
  return (
    <>
      {account.network === 'testnet' ? (
        <Alert tone="info">
          Testnet: fake USDC. Fund this account from the{' '}
          <a href={FAUCET} target="_blank" rel="noreferrer" className="underline">
            faucet
          </a>{' '}
          (it asks for an address that used the mainnet) and send it here with &quot;Send&quot; on Hyperliquid.
        </Alert>
      ) : null}
      <MoveRow account={account} wallet={wallet} status={status} onOpen={onOpen} />
      {account.trading === 'enabled' && account.tradingKeyExpiresAt ? (
        <p className="text-xs text-zinc-500">
          The trading key is valid until {formatDate(account.tradingKeyExpiresAt)}. It can place orders, never withdraw.
        </p>
      ) : null}
    </>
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
  open,
  account,
  walletName,
  markets,
  guard,
  protectedPosition,
  onClose,
  handlers,
}: Readonly<{
  open: Open;
  account: VenueAccountResponse | undefined;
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
        onClose={onClose}
        onMove={(units) => handlers.move(open, units)}
      />
    );
  }
  if (account && open === 'transfer') {
    return <TransferSheet account={account} onClose={onClose} onTransfer={handlers.transfer} />;
  }
  if (open === 'guard' && guard) return <GuardSheet guard={guard} onClose={onClose} onSave={handlers.saveGuard} />;
  if (open !== 'trade') return null;
  if (markets.data) {
    return (
      <TradeSheet
        markets={markets.data}
        free={account?.withdrawable ?? null}
        loadCandles={handlers.candles}
        onClose={onClose}
        onPlace={handlers.place}
      />
    );
  }
  return markets.error === undefined ? null : <Alert tone="error">{errorMessage(markets.error)}</Alert>;
}

/**
 * The wallet's account on Hyperliquid (Agents 3-5, 3-6b, 3-7a/b/c): what it holds, its positions
 * and orders, its liquidation guard, and whether the signer's trading key may trade for it. Enabling
 * trading, depositing, withdrawing and placing an order ask for the passkey; closing or protecting a
 * position, cancelling an order, Flatten and moving USDC between spot and perp do not. Deposits and
 * withdrawals show up among the wallet's sends.
 */
export function HyperliquidCard({
  tenantId,
  wallet,
  status,
  onMoved,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): JSX.Element {
  const load = useCallback(() => api.hyperliquidAccount(tenantId, wallet.id), [tenantId, wallet.id]);
  const account = useApiData(load, cacheKey('hyperliquid', tenantId, wallet.id));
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
  return (
    <section className={cn(GLASS, 'space-y-4 p-4 sm:p-6')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-zinc-50">Hyperliquid</h2>
        <span className="flex gap-1.5">
          {data?.network === 'testnet' ? <Badge tone="warn">Testnet</Badge> : null}
          {data ? <TradingBadge account={data} /> : null}
        </span>
      </div>
      {account.error === undefined ? null : <Alert tone="error">{errorMessage(account.error)}</Alert>}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {data === undefined && account.error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      {data ? (
        <AccountBody
          account={data}
          wallet={wallet}
          status={status}
          marks={marksOf(markets.data?.markets)}
          orders={orders.orders ?? []}
          actions={{ busy, onEnable: enable, onTrade: openTrade }}
          positionActions={{ close: closePosition, protect: openProtect }}
          emergency={{
            guard: guard.data,
            flatten: orders.flatten,
            liveOrders: orders.orders?.filter(isLive).length ?? 0,
            onFlatten: flatten,
            onEditGuard: status.canManage
              ? () => {
                  setOpen('guard');
                }
              : undefined,
          }}
        />
      ) : null}
      {orders.orders ? (
        <OrdersList
          orders={orders.orders}
          canCancel={blockOf('reduce', wallet, status) === undefined}
          onCancel={cancel}
        />
      ) : null}
      {data ? <AccountFooter account={data} wallet={wallet} status={status} onOpen={setOpen} /> : null}
      <CardSheets
        open={open}
        account={data}
        walletName={wallet.name}
        markets={markets}
        guard={guard.data}
        protectedPosition={data?.positions.find((p) => p.market === protecting)}
        onClose={() => {
          setOpen(null);
          setProtecting(null);
        }}
        handlers={{ move, transfer, place, saveGuard, protect, candles }}
      />
    </section>
  );
}
