'use client';

import type { AgentsStatusResponse, ManagedWalletView, VenueAccountResponse } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { Badge } from '@/components/ui.tsx';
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

/** The card's title: the venue, its testnet, and whether trading is on. */
export function VenueTitle({
  venue,
  account,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse | undefined }>): JSX.Element {
  return (
    <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-50">
      {venue.name}
      {account?.network === 'testnet' ? <Badge tone="warn">Testnet</Badge> : null}
      {account ? <TradingBadge venue={venue} account={account} /> : null}
    </h2>
  );
}

export function Figure({ label, value }: Readonly<{ label: string; value: string }>): JSX.Element {
  return (
    <div className="min-w-0">
      <p className="text-xs text-zinc-400">{label}</p>
      <p className="mt-0.5 text-sm font-medium text-zinc-100 tabular-nums">{value}</p>
    </div>
  );
}

/** The account in figures under the card's title: what is free, in use, and on the spot balance where there is one. */
export function AccountFigures({
  venue,
  account,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse }>): JSX.Element {
  return (
    <div className="grid grid-cols-3 gap-3">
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

/** Trade, or Enable trading first. */
function TradeAction({
  venue,
  account,
  blocked,
  actions,
}: Readonly<{
  venue: PerpVenue;
  account: VenueAccountResponse | undefined;
  blocked: string | undefined;
  actions: AccountActions;
}>): JSX.Element {
  if (account !== undefined && account.trading !== 'enabled') {
    return (
      <ActionButton
        label={actions.busy ? 'Enabling…' : 'Enable'}
        icon={<TradeIcon />}
        primary
        disabled={blocked !== undefined || actions.busy}
        title={blocked ?? `Enable trading: the signer gets a key for the orders. ${venue.tradingKey}`}
        onClick={actions.onEnable}
      />
    );
  }
  return (
    <ActionButton
      label="Trade"
      icon={<TradeIcon />}
      primary
      disabled={blocked !== undefined}
      title={blocked}
      onClick={actions.onTrade}
    />
  );
}

/** Spot ↔ Perp: USDC between the account's two balances. */
function TransferAction({
  account,
  blocked,
  onOpen,
}: Readonly<{
  account: VenueAccountResponse | undefined;
  blocked: string | undefined;
  onOpen: (move: Move) => void;
}>): JSX.Element {
  const nothingToMove = account !== undefined && !idleSpot(account) && Number(account.withdrawable) <= 0;
  return (
    <ActionButton
      label="Spot ↔ Perp"
      icon={<TransferIcon />}
      disabled={blocked !== undefined || nothingToMove}
      title={blocked ?? (nothingToMove ? 'Nothing to move' : 'Move USDC between the spot and perp balances')}
      onClick={() => {
        onOpen('transfer');
      }}
    />
  );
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
 * The round buttons of an account on a venue, under the hero: Trade (or Enable trading first),
 * Deposit, Withdraw, and Spot ↔ Perp where the account has two balances. The liquidation guard is
 * set from its line in the card; pausing, editing, exporting and deleting are the wallet's own,
 * under the hero's menu.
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
  return (
    <div className="flex justify-center gap-4 sm:gap-6">
      <TradeAction venue={venue} account={account} blocked={blocked('trading')} actions={actions} />
      <ActionButton
        label="Deposit"
        icon={<DepositIcon />}
        disabled={deposit.blocked !== undefined}
        title={deposit.blocked}
        onClick={deposit.open}
      />
      <ActionButton
        label="Withdraw"
        icon={<WithdrawIcon />}
        disabled={withdraw.blocked !== undefined}
        title={withdraw.blocked}
        onClick={withdraw.open}
      />
      {venue.spotBalance ? (
        <TransferAction account={account} blocked={blocked('transfer')} onOpen={actions.onOpen} />
      ) : null}
    </div>
  );
}
