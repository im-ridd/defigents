'use client';

import type { AgentsStatusResponse, ManagedWalletView, VenueAccountResponse } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { Badge, Button } from '@/components/ui.tsx';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { idleSpot } from '@/lib/venue-funds.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { perpValue } from '@/lib/wallet-value.ts';
import { ActionButton, DepositIcon, TradeIcon, TransferIcon, WithdrawIcon } from './look.tsx';

/** What moves USDC in, out of and inside an account. */
export type Move = 'deposit' | 'withdraw' | 'transfer';

/** Why an action on the account is off, or nothing when it can be used. */
export function blockOf(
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

function TradingBadge({ venue, account }: Readonly<{ venue: PerpVenue; account: VenueAccountResponse }>): JSX.Element {
  if (account.trading === 'enabled') {
    const until = account.tradingKeyExpiresAt;
    const valid = until ? `The trading key is valid until ${formatDate(until)}.` : 'The signer holds the trading key.';
    return (
      <span title={`${valid} ${venue.tradingKey}`}>
        <Badge tone="good">Trading on</Badge>
      </span>
    );
  }
  if (account.trading === 'unknown') return <Badge>Trading unknown</Badge>;
  return <Badge>Trading off</Badge>;
}

/** The account's title: its testnet, and whether trading is on; the venue's name is read right above, in the list. */
export function VenueTitle({
  venue,
  account,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse | undefined }>): JSX.Element {
  return (
    <h2 className="flex items-center gap-2">
      <span className="sr-only">{venue.name}</span>
      {account?.network === 'testnet' ? <Badge tone="warn">Testnet</Badge> : null}
      {account ? <TradingBadge venue={venue} account={account} /> : null}
    </h2>
  );
}

function Figure({ label, value }: Readonly<{ label: string; value: string }>): JSX.Element {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm text-sub">{label}</p>
      <p className="mt-0.5 text-lg font-medium text-ink tabular-nums sm:text-xl">{value}</p>
    </div>
  );
}

/** The account in figures under its title: what is free, in use, and on the spot balance where there is one. */
export function AccountFigures({
  venue,
  account,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse }>): JSX.Element {
  return (
    <div className="grid grid-cols-3 gap-3 sm:flex sm:gap-9">
      {venue.spotBalance ? null : <Figure label="Value" value={formatUsd(String(perpValue(account)))} />}
      <Figure label="Free" value={formatUsd(account.withdrawable)} />
      <Figure label="Margin used" value={formatUsd(account.marginUsed)} />
      {venue.spotBalance ? <Figure label="Spot USDC" value={formatUsd(account.spotUsdc)} /> : null}
    </div>
  );
}

/** One of the two ways money moves, where the exchange has a sheet of its own for it. */
export interface OwnMove {
  /** Why it is off, or nothing. */
  readonly blocked: string | undefined;
  readonly open: () => void;
}

/** The money of an exchange that takes and pays it in a way of its own (Arch's bridge, ADR 0060). */
export interface OwnMoney {
  readonly deposit: OwnMove;
  readonly withdraw: OwnMove;
  /** What the account lacks, in place of the usual guide. */
  readonly notes: ReactNode;
}

export interface AccountActions {
  /** The trading key is being made and approved. */
  busy: boolean;
  onEnable: () => void;
  onTrade: () => void;
  onOpen: (move: Move) => void;
}

/** A button of the account: round under the figures on a phone, plain beside them on a computer. */
interface AccountButton {
  readonly label: string;
  readonly icon: ReactNode;
  /** Why it is off, or nothing. */
  readonly blocked: string | undefined;
  readonly title?: string | undefined;
  readonly onClick: () => void;
}

/** What enabling trading does, under the button's name. */
export function enableHint(venue: PerpVenue): string {
  return `Enable trading: the signer gets a key for the orders. ${venue.tradingKey}`;
}

/** Trade, or Enable trading first. */
function tradeButton(
  venue: PerpVenue,
  account: VenueAccountResponse | undefined,
  blocked: string | undefined,
  actions: AccountActions,
): AccountButton {
  if (account !== undefined && account.trading !== 'enabled') {
    return {
      label: actions.busy ? 'Enabling…' : 'Enable',
      icon: <TradeIcon />,
      blocked: blocked ?? (actions.busy ? 'Enabling…' : undefined),
      title: enableHint(venue),
      onClick: actions.onEnable,
    };
  }
  return { label: 'Trade', icon: <TradeIcon />, blocked, onClick: actions.onTrade };
}

/** Spot ↔ Perp: USDC between the account's two balances. */
function transferButton(
  account: VenueAccountResponse | undefined,
  blocked: string | undefined,
  onOpen: (move: Move) => void,
): AccountButton {
  const nothingToMove = account !== undefined && !idleSpot(account) && Number(account.withdrawable) <= 0;
  return {
    label: 'Spot ↔ Perp',
    icon: <TransferIcon />,
    blocked: blocked ?? (nothingToMove ? 'Nothing to move' : undefined),
    title: 'Move USDC between the spot and perp balances',
    onClick: () => {
      onOpen('transfer');
    },
  };
}

/** Deposit and Withdraw where the wallet sends USDC on the exchange's own chain. */
function usualMoves(
  account: VenueAccountResponse | undefined,
  wallet: ManagedWalletView,
  status: AgentsStatusResponse,
  onOpen: (move: Move) => void,
): Pick<OwnMoney, 'deposit' | 'withdraw'> {
  const nothingFree = Number(account?.withdrawable ?? 0) <= 0 ? 'Nothing free to withdraw' : undefined;
  const noWithdrawal = account ? blockOf('withdraw', wallet, status) : 'Reading the account…';
  return {
    deposit: {
      blocked: account?.deposit ? blockOf('deposit', wallet, status) : 'Deposits are not open here',
      open: () => {
        onOpen('deposit');
      },
    },
    withdraw: {
      blocked: noWithdrawal ?? nothingFree,
      open: () => {
        onOpen('withdraw');
      },
    },
  };
}

/**
 * The buttons of an account on a venue: Trade (or Enable trading first), Deposit, Withdraw, and
 * Spot ↔ Perp where the account has two balances. On a computer the order ticket is always open
 * beside the chart, so Trade is not among them. The liquidation guard is set from its line under the
 * positions; pausing, editing, exporting and deleting are the wallet's own, under the hero's menu.
 */
export function PerpActions({
  venue,
  account,
  wallet,
  status,
  own,
  actions,
}: Readonly<{
  venue: PerpVenue;
  account: VenueAccountResponse | undefined;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  own: OwnMoney | undefined;
  actions: AccountActions;
}>): JSX.Element {
  const blocked = (move: Move | 'trading'): string | undefined =>
    account ? blockOf(move, wallet, status) : 'Reading the account…';
  const { deposit, withdraw } = own ?? usualMoves(account, wallet, status, actions.onOpen);
  const trade = tradeButton(venue, account, blocked('trading'), actions);
  const money: AccountButton[] = [
    { label: 'Deposit', icon: <DepositIcon />, blocked: deposit.blocked, onClick: deposit.open },
    { label: 'Withdraw', icon: <WithdrawIcon />, blocked: withdraw.blocked, onClick: withdraw.open },
  ];
  if (venue.spotBalance) money.push(transferButton(account, blocked('transfer'), actions.onOpen));
  return (
    <>
      <div className="flex w-full justify-center gap-4 sm:gap-6 nav:justify-start lg:hidden">
        {[trade, ...money].map((button) => (
          <ActionButton
            key={button.label}
            label={button.label}
            icon={button.icon}
            primary={button === trade}
            disabled={button.blocked !== undefined}
            title={button.blocked ?? button.title}
            onClick={button.onClick}
          />
        ))}
      </div>
      <div className="hidden gap-2 lg:flex">
        {money.map((button) => (
          <Button
            key={button.label}
            variant="secondary"
            disabled={button.blocked !== undefined}
            title={button.blocked ?? button.title}
            onClick={button.onClick}
          >
            {button.label}
          </Button>
        ))}
      </div>
    </>
  );
}
