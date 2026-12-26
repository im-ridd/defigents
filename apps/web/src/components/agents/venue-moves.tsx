'use client';

import type { PortfolioResponse, VenueAccountResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { feeCoin, fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { depositable, depositProblem, idleSpot, truncateDecimals, withdrawProblem } from '@/lib/venue-funds.ts';
import type { VenueApi } from '@/lib/venue-api.ts';
import type { PerpVenue } from '@/lib/venues.ts';

/** USDC on the venues and on the chains it comes from. */
const USDC_DECIMALS = 6;

/** USDC into a venue's account or back to the wallet: both ask for the passkey. */
export type FundsMove = 'deposit' | 'withdraw';

/**
 * What an account needs whether or not orders can be placed on it: its trading key, and USDC in and
 * out. Errors of the key go to `onError`; the ones of a move come back to its sheet.
 */
export function useAccountMoves({
  calls,
  reload,
  onError,
  onMoved,
}: Readonly<{
  calls: Pick<VenueApi, 'enableTrading' | 'disableTrading' | 'deposit' | 'withdraw'>;
  reload: () => Promise<void>;
  onError: (message: string | null) => void;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): {
  enabling: boolean;
  enable: () => void;
  disable: () => Promise<void>;
  move: (kind: FundsMove, units: string) => Promise<void>;
} {
  const [enabling, setEnabling] = useState(false);
  const enable = (): void => {
    setEnabling(true);
    onError(null);
    withReauth(calls.enableTrading)
      .then(() => reload())
      .catch((failure: unknown) => {
        onError(errorMessage(failure));
      })
      .finally(() => {
        setEnabling(false);
      });
  };
  const disable = async (): Promise<void> => {
    onError(null);
    try {
      await calls.disableTrading();
      await reload();
    } catch (failure) {
      onError(errorMessage(failure));
    }
  };
  const move = async (kind: FundsMove, units: string): Promise<void> => {
    await withReauth(() => (kind === 'deposit' ? calls.deposit(units) : calls.withdraw(units)));
    onMoved();
    await reload();
  };
  return { enabling, enable, disable, move };
}

/** Why the wallet or the account cannot pay this move (3-10g), or null. */
function moveProblem(
  move: FundsMove,
  units: bigint,
  venue: PerpVenue,
  account: VenueAccountResponse,
  holdings: PortfolioResponse['assets'] | undefined,
): string | null {
  if (move === 'withdraw') return withdrawProblem(units, account, venue);
  return account.deposit ? depositProblem(units, account.deposit, venue.chainName, holdings) : null;
}

/** What a withdrawal costs besides the network: the venue's own fee, or the wallet's coin for its transaction. */
function keptOf(venue: PerpVenue): string {
  if (venue.withdrawal === 'request') return ` The venue keeps ${venue.withdrawalFee} USDC.`;
  return ` It is a transaction of the wallet: it needs a little ${feeCoin(venue.chain).symbol} for the network fee.`;
}

/** What can move, and the button that takes all of it. */
function Available({
  amount,
  where,
  onMax,
}: Readonly<{ amount: string | null; where: string; onMax: (amount: string) => void }>): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2">
      <span className="min-w-0 text-sm">
        <span className="block text-xs text-zinc-400">Available {where}</span>
        <span className="block font-semibold text-zinc-50 tabular-nums">
          {amount === null ? '…' : `${formatAmount(amount)} USDC`}
        </span>
      </span>
      <button
        type="button"
        disabled={amount === null || Number(amount) <= 0}
        onClick={() => {
          if (amount !== null) onMax(amount);
        }}
        className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/15 disabled:opacity-40"
      >
        Max
      </button>
    </div>
  );
}

/** One amount of USDC to move, with the venue's rules written next to it. */
export function MoveSheet({
  move,
  venue,
  account,
  walletName,
  holdings,
  onClose,
  onMove,
}: Readonly<{
  move: FundsMove;
  venue: PerpVenue;
  account: VenueAccountResponse;
  walletName: string;
  /** What the wallet holds on chain: a deposit needs its USDC there, and the coin of the fees. */
  holdings: PortfolioResponse['assets'] | undefined;
  onClose: () => void;
  onMove: (units: string) => Promise<void>;
}>): JSX.Element {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deposit = move === 'deposit';
  const fromWallet = account.deposit ? depositable(account.deposit, holdings) : null;
  const available = deposit ? fromWallet : truncateDecimals(account.withdrawable, USDC_DECIMALS);
  const units = toBaseUnits(typed, USDC_DECIMALS);
  const minimum = deposit && account.deposit ? BigInt(account.deposit.minimum) : 1n;
  const tooSmall = units !== null && BigInt(units) < minimum;
  const smallest = fromBaseUnits(minimum.toString(), USDC_DECIMALS);
  const short = units === null ? null : moveProblem(move, BigInt(units), venue, account, holdings);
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
  return (
    <Sheet open onClose={onClose} title={deposit ? `Deposit to ${venue.name}` : `Withdraw from ${venue.name}`}>
      <div className="space-y-4">
        <Available
          amount={available}
          where={deposit ? `in ${walletName} on ${venue.chainName}` : `on ${venue.name}`}
          onMax={setTyped}
        />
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
              ? `At least ${smallest} USDC: ${venue.smallDeposits}.`
              : `Back to ${walletName} on ${venue.chainName}.${keptOf(venue)}`
          }
        />
        {deposit && tooSmall ? <Alert tone="warning">Deposit at least {smallest} USDC.</Alert> : null}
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

/** Where the testnet's fake USDC comes from. */
function TestnetGuide({ venue }: Readonly<{ venue: PerpVenue }>): JSX.Element {
  if (venue.faucet === null)
    return <Alert tone="info">Testnet: fake USDC, from {venue.name}&apos;s own test site.</Alert>;
  return (
    <Alert tone="info">
      Testnet: fake USDC. Fund this account from the{' '}
      <a href={venue.faucet} target="_blank" rel="noreferrer" className="underline">
        faucet
      </a>{' '}
      (it asks for an address that used the mainnet).
    </Alert>
  );
}

/** What the account needs before it can trade: USDC on the venue, brought from its chain. */
export function FundsGuide({
  venue,
  account,
  walletName,
}: Readonly<{ venue: PerpVenue; account: VenueAccountResponse; walletName: string }>): JSX.Element | null {
  if (venue.spotBalance && idleSpot(account)) {
    return (
      <Alert tone="info">
        {formatUsd(account.spotUsdc)} of USDC is on the spot balance: orders use the perp balance only. Move it with
        &quot;Spot ↔ Perp&quot;.
      </Alert>
    );
  }
  if (Number(account.equity) > 0) return null;
  if (account.network === 'testnet') return <TestnetGuide venue={venue} />;
  return (
    <Alert tone="info">
      To trade, this account needs USDC. Deposit it from {walletName} on {venue.chainName}: the wallet needs the USDC
      there and a little {feeCoin(venue.chain).symbol} on {venue.chainName} to pay the deposit&apos;s network fee.
      Trading on {venue.name} itself costs no gas.
      {account.trading === 'enabled' || !venue.fundsFirst
        ? ''
        : ` Deposit first: ${venue.name} enables trading only on an account that holds funds.`}
    </Alert>
  );
}
