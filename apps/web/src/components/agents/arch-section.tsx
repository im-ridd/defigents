'use client';

import type {
  AgentsStatusResponse,
  ArchAccountResponse,
  ManagedWalletView,
  PortfolioResponse,
} from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, Button, cn } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { useArchApi } from '@/lib/arch-api.ts';
import { archFree, USDC_DECIMALS, type ArchAccount } from '@/lib/arch.ts';
import { formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import type { ApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { ArchDepositSheet } from './arch-deposit.tsx';
import { ArchWithdrawSheet } from './arch-withdraw.tsx';
import { ActionButton, DepositIcon, GLASS, TradeIcon, WithdrawIcon } from './look.tsx';
import { AddressLine } from './parts.tsx';
import { blockOf, Figure } from './perp-account.tsx';

/** Each reading asks Arch's exchange, chain and bridge. */
const POLL_MS = 15_000;

type Open = 'deposit' | 'withdraw' | null;

/** Why money cannot go in, or nothing. */
function depositBlock(
  account: ArchAccount,
  wallet: ManagedWalletView,
  status: AgentsStatusResponse,
): string | undefined {
  const blocked = blockOf('deposit', wallet, status);
  if (blocked !== undefined) return blocked;
  if (!account.canPayFees) return 'It needs a little ARCH first';
  return account.depositsOpen ? undefined : 'Arch takes no deposits right now';
}

/** Why money cannot come out, or nothing. */
function withdrawBlock(
  account: ArchAccount,
  wallet: ManagedWalletView,
  status: AgentsStatusResponse,
): string | undefined {
  const blocked = blockOf('withdraw', wallet, status);
  if (blocked !== undefined) return blocked;
  if (archFree(account) === 0n) return 'Nothing free to withdraw';
  if (!account.canPayFees) return 'It needs a little ARCH first';
  return account.withdrawalsOpen ? undefined : 'Arch pays no withdrawals right now';
}

/** Deposit and Withdraw, or Enable first. */
function Actions({
  data,
  wallet,
  status,
  enabling,
  onEnable,
  onOpen,
}: Readonly<{
  data: ArchAccountResponse;
  wallet: ManagedWalletView;
  status: AgentsStatusResponse;
  enabling: boolean;
  onEnable: () => void;
  onOpen: (sheet: Open) => void;
}>): JSX.Element {
  const { account } = data;
  if (account === null) {
    const blocked = blockOf('trading', wallet, status);
    return (
      <ActionButton
        label={enabling ? 'Enabling…' : 'Enable'}
        icon={<TradeIcon />}
        primary
        disabled={blocked !== undefined || enabling}
        title={blocked}
        onClick={onEnable}
      />
    );
  }
  const noDeposit = depositBlock(account, wallet, status);
  const noWithdrawal = withdrawBlock(account, wallet, status);
  return (
    <>
      <ActionButton
        label="Deposit"
        icon={<DepositIcon />}
        primary
        disabled={noDeposit !== undefined}
        title={noDeposit}
        onClick={() => {
          onOpen('deposit');
        }}
      />
      <ActionButton
        label="Withdraw"
        icon={<WithdrawIcon />}
        disabled={noWithdrawal !== undefined}
        title={noWithdrawal}
        onClick={() => {
          onOpen('withdraw');
        }}
      />
    </>
  );
}

/** The wallet has none of the coin that pays a withdrawal's network fees: how to get it. */
function MissingArch({
  address,
  canAsk,
  asking,
  onAsk,
}: Readonly<{ address: string; canAsk: boolean; asking: boolean; onAsk: () => void }>): JSX.Element {
  return (
    <Alert tone="warning">
      <div className="space-y-3">
        <p>
          It needs a little ARCH, the coin that pays a withdrawal&apos;s network fee: without it money could go in and
          not come out, so deposits wait. Arch gives some to new wallets. If it does not come, send 0.0001 ARCH to this
          address on Arch from another wallet.
        </p>
        <AddressLine label="On Arch" address={address} />
        {canAsk ? (
          <Button variant="secondary" busy={asking} onClick={onAsk}>
            Ask Arch again
          </Button>
        ) : null}
      </div>
    </Alert>
  );
}

function AccountBody({
  account,
  canAsk,
  asking,
  onAsk,
}: Readonly<{ account: ArchAccount; canAsk: boolean; asking: boolean; onAsk: () => void }>): JSX.Element {
  const outside = fromBaseUnits(account.inWallet, USDC_DECIMALS);
  const free = fromBaseUnits(archFree(account).toString(), USDC_DECIMALS);
  const total = Number(account.equity) + Number(outside);
  return (
    <>
      <div className="grid grid-cols-3 gap-3">
        <Figure label="Value" value={formatUsd(String(total))} />
        <Figure label="Free" value={formatUsd(free)} />
        <Figure label="Margin used" value={formatUsd(account.marginUsed)} />
      </div>
      {account.canPayFees ? null : (
        <MissingArch address={account.address} canAsk={canAsk} asking={asking} onAsk={onAsk} />
      )}
      {Number(outside) > 0 ? (
        <Alert tone="info">
          {formatUsd(outside)} already left the trading account and waits in the wallet on Arch: the next withdrawal
          takes it first.
        </Alert>
      ) : null}
      {account.depositsOpen && account.withdrawalsOpen ? null : (
        <Alert tone="warning">
          Arch&apos;s bridge is closed right now for{' '}
          {[account.depositsOpen ? '' : 'deposits', account.withdrawalsOpen ? '' : 'withdrawals']
            .filter((what) => what !== '')
            .join(' and ')}
          .
        </Alert>
      )}
      <p className="text-sm text-zinc-400">
        For now you can bring USDC in and take it out: orders on Arch come with the next step.
      </p>
      {account.canPayFees ? <AddressLine label="On Arch" address={account.address} /> : null}
    </>
  );
}

/** What the card says before there is an account. */
function Intro({ possible }: Readonly<{ possible: boolean }>): JSX.Element {
  if (!possible) {
    return (
      <Alert tone="info">
        Arch needs a wallet with a recovery phrase: this one was imported with a single key. Create a wallet in Agents
        to use Arch.
      </Alert>
    );
  }
  return (
    <Alert tone="info">
      Enable makes a third address of this wallet, for Arch, from the same recovery phrase, and asks Arch for the little
      ARCH a withdrawal costs. No money moves.
    </Alert>
  );
}

/**
 * The money of a managed wallet on Arch (Agents 9-6a, ADR 0060), where the other exchanges have their
 * account: enable it, bring USDC in from five networks, take it out. No orders yet.
 */
export function ArchSection({
  tenantId,
  wallet,
  wallets,
  status,
  arch,
  live,
  holdings,
  onMoved,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  status: AgentsStatusResponse;
  arch: ApiData<ArchAccountResponse>;
  /** The section shows: the account is read again every few seconds. */
  live: boolean;
  holdings: PortfolioResponse['assets'] | undefined;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): JSX.Element {
  const calls = useArchApi(tenantId, wallet.id);
  const [open, setOpen] = useState<Open>(null);
  const { busy, error, run } = useCall();
  const { data, reload } = arch;
  const account = data?.account ?? null;
  usePoll(reload, POLL_MS, live && account !== null);
  const enable = (): void => {
    run(async () => {
      await withReauth(calls.enable);
      await reload();
    });
  };
  const close = (): void => {
    setOpen(null);
  };
  const moved = async <T,>(call: Promise<T>): Promise<T> => {
    const done = await call;
    close();
    onMoved();
    await reload();
    return done;
  };
  return (
    <div className="space-y-5">
      {data?.possible ? (
        <div className="flex justify-center gap-4 sm:gap-6">
          <Actions data={data} wallet={wallet} status={status} enabling={busy} onEnable={enable} onOpen={setOpen} />
        </div>
      ) : null}
      <section className={cn(GLASS, 'space-y-4 p-4 sm:p-6')}>
        <h2 className="flex min-h-9 items-center gap-2 text-base font-semibold text-zinc-50">
          Arch
          <Badge>No orders yet</Badge>
        </h2>
        {arch.error === undefined ? null : <Alert tone="error">{errorMessage(arch.error)}</Alert>}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {data === undefined && arch.error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
        {data && account === null ? <Intro possible={data.possible} /> : null}
        {account ? (
          <AccountBody
            account={account}
            canAsk={blockOf('trading', wallet, status) === undefined}
            asking={busy}
            onAsk={enable}
          />
        ) : null}
      </section>
      {data && account && open === 'deposit' ? (
        <ArchDepositSheet
          tenantId={tenantId}
          wallet={wallet}
          data={data}
          account={account}
          holdings={holdings}
          ask={calls.depositAddresses}
          onDeposit={(body) => moved(calls.deposit(body))}
          onClose={close}
        />
      ) : null}
      {data && account && open === 'withdraw' ? (
        <ArchWithdrawSheet
          tenantId={tenantId}
          wallet={wallet}
          wallets={wallets}
          data={data}
          account={account}
          paused={status.pausedAt !== null || wallet.pausedAt !== null}
          onWithdraw={(body) => moved(calls.withdraw(body))}
          onClose={close}
        />
      ) : null}
    </div>
  );
}
