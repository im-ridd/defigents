'use client';

import type {
  AgentsStatusResponse,
  ManagedWalletView,
  PlaceOrderBody,
  ProtectPositionBody,
  TradeOrderView,
  VenueAccountResponse,
  VenueMarketView,
  VenuePositionView,
} from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, cn, Field } from '@/components/ui.tsx';
import { toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { coinOf, isLive, liquidationDistance } from '@/lib/trade.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { GLASS } from './look.tsx';
import { ProtectSheet } from './exits.tsx';
import { OrdersList, TradeSheet } from './trade.tsx';

/** USDC on Hyperliquid and on Arbitrum. */
const USDC_DECIMALS = 6;
const FAUCET = 'https://app.hyperliquid-testnet.xyz/drip';
/** How often live orders are read again while the engine works on them. */
const ORDERS_POLL_MS = 4000;

type Move = 'deposit' | 'withdraw';

/** Why an action on the account is off, or nothing when it can be used. */
function blockOf(
  move: Move | 'trading' | 'reduce',
  wallet: ManagedWalletView,
  status: AgentsStatusResponse,
): string | undefined {
  if (!status.canManage) return 'Only owners and admins can do this';
  if (status.signer !== 'ready') return 'The signer is not ready';
  // A withdrawal only brings the funds back to the wallet, a close or a cancel only lowers the risk:
  // they go through while paused.
  const paused = status.pausedAt !== null || wallet.pausedAt !== null;
  if (move !== 'withdraw' && move !== 'reduce' && paused) return 'Paused: resume it first';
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

/** Close at the market, in two taps: the first one asks, the second one sends. */
function CloseButton({ onClose }: Readonly<{ onClose: () => Promise<void> }>): JSX.Element {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = (): void => {
    if (!asking) {
      setAsking(true);
      return;
    }
    setBusy(true);
    void onClose().finally(() => {
      setBusy(false);
      setAsking(false);
    });
  };
  return (
    <Button variant={asking ? 'danger' : 'ghost'} busy={busy} onClick={close}>
      {asking ? 'Close at market?' : 'Close'}
    </Button>
  );
}

function LiquidationNote({
  position,
  mark,
}: Readonly<{ position: VenuePositionView; mark: string | null }>): JSX.Element | null {
  if (position.liquidationPrice === null) return null;
  const distance = liquidationDistance(position, mark);
  const near = distance !== null && distance < 10;
  return (
    <span className={cn(near && 'text-amber-300')}>
      Liq. {formatUsd(position.liquidationPrice)}
      {distance === null ? '' : ` (${distance.toFixed(1)}% away)`}
    </span>
  );
}

/** What can be done to a position from here; absent when nothing (trading off, wallet removed). */
interface PositionActions {
  close: (market: string) => Promise<void>;
  protect: (market: string) => void;
}

function PositionRow({
  position,
  mark,
  actions,
}: Readonly<{
  position: VenuePositionView;
  mark: string | null;
  actions: PositionActions | undefined;
}>): JSX.Element {
  const coin = coinOf(position.market);
  const pnl = Number(position.unrealizedPnl);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <span className="flex items-center gap-2">
        <span className="font-medium text-zinc-100">{coin}</span>
        <Badge tone={position.side === 'long' ? 'good' : 'bad'}>
          {position.side === 'long' ? 'Long' : 'Short'}
          {position.leverage === null ? '' : ` ${position.leverage}x`}
        </Badge>
      </span>
      <span className="flex flex-wrap items-center gap-x-4 text-zinc-400 tabular-nums">
        <span>
          {formatAmount(position.size)} · {formatUsd(position.value)}
        </span>
        <span className={cn(pnl > 0 && 'text-emerald-300', pnl < 0 && 'text-red-300')}>
          {formatUsd(position.unrealizedPnl)}
        </span>
        <LiquidationNote position={position} mark={mark} />
        {actions ? (
          <span className="flex gap-1">
            <Button
              variant="ghost"
              onClick={() => {
                actions.protect(position.market);
              }}
            >
              Protect
            </Button>
            <CloseButton onClose={() => actions.close(position.market)} />
          </span>
        ) : null}
      </span>
    </li>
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
  actions,
}: Readonly<{
  account: VenueAccountResponse;
  marks: ReadonlyMap<string, string | null>;
  actions: PositionActions | undefined;
}>): JSX.Element {
  if (account.positions.length === 0) return <p className="text-sm text-zinc-500">No open positions.</p>;
  return (
    <ul className="divide-y divide-zinc-800">
      {account.positions.map((p) => (
        <PositionRow key={p.market} position={p} mark={marks.get(p.market) ?? null} actions={actions} />
      ))}
    </ul>
  );
}

interface AccountActions {
  busy: boolean;
  onEnable: () => void;
  onOpen: (move: Move) => void;
  onTrade: () => void;
}

function ActionRow({
  account,
  wallet,
  status,
  actions,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  actions: AccountActions;
}>): JSX.Element {
  const tradingBlock = blockOf('trading', wallet, status);
  const depositBlock = blockOf('deposit', wallet, status);
  const withdrawBlock = blockOf('withdraw', wallet, status);
  const enabled = account.trading === 'enabled';
  return (
    <div className="flex flex-wrap gap-2">
      {enabled ? (
        <Button disabled={tradingBlock !== undefined} title={tradingBlock} onClick={actions.onTrade}>
          Trade
        </Button>
      ) : (
        <Button
          busy={actions.busy}
          disabled={tradingBlock !== undefined}
          title={tradingBlock}
          onClick={actions.onEnable}
        >
          Enable trading
        </Button>
      )}
      {account.deposit ? (
        <Button
          variant="secondary"
          disabled={depositBlock !== undefined}
          title={depositBlock}
          onClick={() => {
            actions.onOpen('deposit');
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
          actions.onOpen('withdraw');
        }}
      >
        Withdraw
      </Button>
    </div>
  );
}

function AccountBody({
  account,
  wallet,
  status,
  marks,
  actions,
  positionActions,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  marks: ReadonlyMap<string, string | null>;
  actions: AccountActions;
  positionActions: PositionActions;
}>): JSX.Element {
  const canReduce = blockOf('reduce', wallet, status) === undefined && account.trading === 'enabled';
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label="Account value" value={formatUsd(account.equity)} />
        <Figure label="Withdrawable" value={formatUsd(account.withdrawable)} />
        <Figure label="Margin used" value={formatUsd(account.marginUsed)} />
        <Figure label="Spot USDC" value={formatUsd(account.spotUsdc)} />
      </div>
      <Positions account={account} marks={marks} actions={canReduce ? positionActions : undefined} />
      {account.trading === 'enabled' && account.tradingKeyExpiresAt ? (
        <p className="text-xs text-zinc-500">
          The trading key is valid until {formatDate(account.tradingKeyExpiresAt)}. It can place orders, never withdraw.
        </p>
      ) : null}
      <FundsGuide account={account} walletName={wallet.name} />
      {account.network === 'testnet' ? (
        <Alert tone="info">
          Testnet: fake USDC. Fund this account from the{' '}
          <a href={FAUCET} target="_blank" rel="noreferrer" className="underline">
            faucet
          </a>{' '}
          (it asks for an address that used the mainnet) and send it here with &quot;Send&quot; on Hyperliquid.
        </Alert>
      ) : null}
      <ActionRow account={account} wallet={wallet} status={status} actions={actions} />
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
): { orders: readonly TradeOrderView[] | undefined; reload: () => Promise<void> } {
  const load = useCallback(() => api.hyperliquidOrders(tenantId, walletId), [tenantId, walletId]);
  const data = useApiData(load, cacheKey('hyperliquid-orders', tenantId, walletId));
  const reload = data.reload;
  const live = data.data?.orders.filter(isLive).length ?? 0;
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
  return { orders: data.data?.orders, reload };
}

/**
 * The wallet's account on Hyperliquid (Agents 3-5, 3-6b, 3-7a): what it holds, its positions and
 * orders, and whether the signer's trading key may trade for it. Enabling trading, depositing,
 * withdrawing and placing an order ask for the passkey; closing or protecting a position and
 * cancelling an order do not, as they only lower the risk. Deposits and withdrawals show up among
 * the wallet's sends.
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
  const [open, setOpen] = useState<Move | 'trade' | null>(null);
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
  const move = async (kind: Move, units: string): Promise<void> => {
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
  const openTrade = (): void => {
    setOpen('trade');
    void markets.reload();
  };
  const data = account.data;
  const protectedPosition = data?.positions.find((p) => p.market === protecting);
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
          actions={{ busy, onEnable: enable, onOpen: setOpen, onTrade: openTrade }}
          positionActions={{ close: closePosition, protect: openProtect }}
        />
      ) : null}
      {orders.orders ? (
        <OrdersList
          orders={orders.orders}
          canCancel={blockOf('reduce', wallet, status) === undefined}
          onCancel={cancel}
        />
      ) : null}
      {data && (open === 'deposit' || open === 'withdraw') ? (
        <MoveSheet
          move={open}
          account={data}
          walletName={wallet.name}
          onClose={() => {
            setOpen(null);
          }}
          onMove={(units) => move(open, units)}
        />
      ) : null}
      {open === 'trade' && markets.data ? (
        <TradeSheet
          markets={markets.data}
          onClose={() => {
            setOpen(null);
          }}
          onPlace={place}
        />
      ) : null}
      {protectedPosition ? (
        <ProtectSheet
          position={protectedPosition}
          market={markets.data?.markets.find((m) => m.market === protectedPosition.market)}
          onClose={() => {
            setProtecting(null);
          }}
          onProtect={protect}
        />
      ) : null}
      {open === 'trade' && markets.data === undefined && markets.error !== undefined ? (
        <Alert tone="error">{errorMessage(markets.error)}</Alert>
      ) : null}
    </section>
  );
}
