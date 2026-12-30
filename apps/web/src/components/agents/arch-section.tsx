'use client';

import type {
  AgentsStatusResponse,
  ArchAccountResponse,
  ManagedWalletView,
  PortfolioResponse,
  VenueAccountResponse,
} from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { useArchApi } from '@/lib/arch-api.ts';
import { archFree, USDC_DECIMALS, type ArchAccount } from '@/lib/arch.ts';
import { formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import type { ApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { perpValue } from '@/lib/wallet-value.ts';
import { ArchDepositSheet } from './arch-deposit.tsx';
import { ArchWithdrawSheet } from './arch-withdraw.tsx';
import { ActionButton, TradeIcon } from './look.tsx';
import { AddressLine } from './parts.tsx';
import { blockOf, type OwnMoney } from './perp-account.tsx';
import { PerpSection } from './perp-section.tsx';

/** What can move is asked of Arch's exchange, chain and bridge; the trading account is read more often. */
const POLL_MS = 60_000;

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

/** What the account on Arch needs said under its figures: why money cannot move, or where to begin. */
function Notes({
  account,
  empty,
  canAsk,
  asking,
  error,
  onAsk,
}: Readonly<{
  account: ArchAccount;
  /** Nothing in it yet. */
  empty: boolean;
  canAsk: boolean;
  asking: boolean;
  error: string | null;
  onAsk: () => void;
}>): JSX.Element {
  const outside = fromBaseUnits(account.inWallet, USDC_DECIMALS);
  const closed = [account.depositsOpen ? '' : 'deposits', account.withdrawalsOpen ? '' : 'withdrawals'];
  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}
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
          Arch&apos;s bridge is closed right now for {closed.filter((what) => what !== '').join(' and ')}.
        </Alert>
      )}
      {empty && account.canPayFees ? (
        <Alert tone="info">
          To trade, this account needs USDC: Deposit takes it from five networks, at least 10 USDC at a time. Deposit
          first, then Enable trading. Trading on Arch costs no gas.
        </Alert>
      ) : null}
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
      Open account makes a third address of this wallet, for Arch, from the same recovery phrase, and asks Arch for the
      little ARCH a withdrawal costs. No money moves.
    </Alert>
  );
}

/** The wallet has no account on Arch: what it is, and the button that opens it. */
function NoAccount({
  arch,
  blocked,
  opening,
  error,
  picker,
  onOpen,
}: Readonly<{
  arch: ApiData<ArchAccountResponse>;
  blocked: string | undefined;
  opening: boolean;
  error: string | null;
  /** The list of the exchanges, on the first line. */
  picker: ReactNode;
  onOpen: () => void;
}>): JSX.Element {
  const { data } = arch;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-5">
        {picker}
        {data?.possible ? (
          <div className="mx-auto nav:mr-0">
            <ActionButton
              label={opening ? 'Opening…' : 'Open account'}
              icon={<TradeIcon />}
              primary
              disabled={blocked !== undefined || opening}
              title={blocked}
              onClick={onOpen}
            />
          </div>
        ) : null}
      </div>
      <section className="max-w-2xl space-y-4">
        <h2 className="text-lg font-semibold tracking-tight text-ink nav:sr-only">Arch</h2>
        {arch.error === undefined ? null : <Alert tone="error">{errorMessage(arch.error)}</Alert>}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {data === undefined && arch.error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
        {data ? <Intro possible={data.possible} /> : null}
      </section>
    </div>
  );
}

/** Why a move is off while Arch's side of it is not known. */
function unread({ error }: ApiData<ArchAccountResponse>): string {
  return error === undefined ? 'Reading the account…' : 'Arch’s bridge cannot be read right now';
}

/**
 * A managed wallet on Arch (Agents 9-6, ADR 0060): opened once from its recovery phrase, then an
 * account like those of the other exchanges, but for its money, which comes in from five networks and
 * goes back through Arch's bridge with sheets of its own.
 */
export function ArchSection({
  tenantId,
  wallet,
  wallets,
  status,
  arch,
  trading,
  live,
  holdings,
  picker,
  onMoved,
  onOpened,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  status: AgentsStatusResponse;
  /** Its money there: what can move, and through what. */
  arch: ApiData<ArchAccountResponse>;
  /** The trading account; undefined until the wallet has one. */
  trading: ApiData<VenueAccountResponse> | undefined;
  /** The section shows: the account is read again every few seconds. */
  live: boolean;
  holdings: PortfolioResponse['assets'] | undefined;
  /** The list of the exchanges, which opens the account's first line. */
  picker: ReactNode;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
  /** The account was opened: the wallet has one more address. */
  onOpened: () => Promise<void>;
}>): JSX.Element {
  const calls = useArchApi(tenantId, wallet.id);
  const [open, setOpen] = useState<Open>(null);
  const { busy, error, run } = useCall();
  const { data, reload } = arch;
  const account = data?.account ?? null;
  usePoll(reload, POLL_MS, live && account !== null);
  // Asked again it only asks Arch once more for the ARCH of the network fees.
  const enable = (): void => {
    run(async () => {
      await withReauth(calls.enable);
      await Promise.all([reload(), onOpened()]);
    });
  };
  const close = (): void => {
    setOpen(null);
  };
  const moved = async <T,>(call: Promise<T>): Promise<T> => {
    const done = await call;
    close();
    onMoved();
    await Promise.all([reload(), trading?.reload()]);
    return done;
  };
  if (trading === undefined) {
    const blocked = blockOf('trading', wallet, status);
    return <NoAccount arch={arch} blocked={blocked} opening={busy} error={error} picker={picker} onOpen={enable} />;
  }
  const own: OwnMoney = {
    deposit: {
      blocked: account ? depositBlock(account, wallet, status) : unread(arch),
      open: () => {
        setOpen('deposit');
      },
    },
    withdraw: {
      blocked: account ? withdrawBlock(account, wallet, status) : unread(arch),
      open: () => {
        setOpen('withdraw');
      },
    },
    notes: account ? (
      <Notes
        account={account}
        empty={trading.data !== undefined && perpValue(trading.data) <= 0}
        canAsk={blockOf('trading', wallet, status) === undefined}
        asking={busy}
        error={error}
        onAsk={enable}
      />
    ) : null,
  };
  return (
    <>
      <PerpSection
        tenantId={tenantId}
        venue={PERP_VENUES.arch}
        wallet={wallet}
        status={status}
        account={trading}
        live={live}
        holdings={holdings}
        own={own}
        picker={picker}
        onMoved={onMoved}
      />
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
    </>
  );
}
