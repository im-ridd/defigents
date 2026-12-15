'use client';

import type {
  AgentsStatusResponse,
  ManagedWalletView,
  VenueAccountResponse,
  VenuePositionView,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, cn, Field } from '@/components/ui.tsx';
import { toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { GLASS } from './look.tsx';

/** USDC on Hyperliquid and on Arbitrum. */
const USDC_DECIMALS = 6;
const FAUCET = 'https://app.hyperliquid-testnet.xyz/drip';

type Move = 'deposit' | 'withdraw';

/** Why an action on the account is off, or nothing when it can be used. */
function blockOf(move: Move | 'trading', wallet: ManagedWalletView, status: AgentsStatusResponse): string | undefined {
  if (!status.canManage) return 'Only owners and admins can do this';
  if (status.signer !== 'ready') return 'The signer is not ready';
  // A withdrawal only brings the funds back to the wallet: it goes through while paused.
  if (move !== 'withdraw' && (status.pausedAt !== null || wallet.pausedAt !== null)) return 'Paused: resume it first';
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

function PositionRow({ position }: Readonly<{ position: VenuePositionView }>): JSX.Element {
  const coin = position.market.split('perp:')[1] ?? position.market;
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
        {position.liquidationPrice === null ? null : <span>Liq. {formatUsd(position.liquidationPrice)}</span>}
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

function AccountBody({
  account,
  wallet,
  status,
  busy,
  onEnable,
  onOpen,
}: Readonly<{
  account: VenueAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  busy: boolean;
  onEnable: () => void;
  onOpen: (move: Move) => void;
}>): JSX.Element {
  const tradingBlock = blockOf('trading', wallet, status);
  const depositBlock = blockOf('deposit', wallet, status);
  const withdrawBlock = blockOf('withdraw', wallet, status);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Figure label="Account value" value={formatUsd(account.equity)} />
        <Figure label="Withdrawable" value={formatUsd(account.withdrawable)} />
        <Figure label="Margin used" value={formatUsd(account.marginUsed)} />
        <Figure label="Spot USDC" value={formatUsd(account.spotUsdc)} />
      </div>
      {account.positions.length > 0 ? (
        <ul className="divide-y divide-zinc-800">
          {account.positions.map((p) => (
            <PositionRow key={p.market} position={p} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-zinc-500">No open positions.</p>
      )}
      {account.trading === 'enabled' && account.tradingKeyExpiresAt ? (
        <p className="text-xs text-zinc-500">
          The trading key is valid until {formatDate(account.tradingKeyExpiresAt)}.
        </p>
      ) : null}
      {account.network === 'testnet' ? (
        <Alert tone="info">
          Testnet: fake USDC. Fund this account from the{' '}
          <a href={FAUCET} target="_blank" rel="noreferrer" className="underline">
            faucet
          </a>{' '}
          (it asks for an address that used the mainnet) and send it here with &quot;Send&quot; on Hyperliquid.
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {account.trading === 'enabled' ? null : (
          <Button busy={busy} disabled={tradingBlock !== undefined} title={tradingBlock} onClick={onEnable}>
            Enable trading
          </Button>
        )}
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
      </div>
    </>
  );
}

/**
 * The wallet's account on Hyperliquid (Agents 3-5): what it holds, its positions, and whether the
 * signer's trading key may trade for it. Enabling trading, depositing and withdrawing ask for the
 * passkey; deposits and withdrawals show up among the wallet's sends.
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
  const [open, setOpen] = useState<Move | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = account.reload;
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
        <AccountBody account={data} wallet={wallet} status={status} busy={busy} onEnable={enable} onOpen={setOpen} />
      ) : null}
      {data && open ? (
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
    </section>
  );
}
