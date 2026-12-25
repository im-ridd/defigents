'use client';

import type {
  AgentsStatusResponse,
  ManagedWalletView,
  PortfolioResponse,
  VenueAccountResponse,
} from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, cn } from '@/components/ui.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import type { ApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { useVenueApi } from '@/lib/venue-api.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { GLASS } from './look.tsx';
import { AccountFigures, PerpActions, VenueTitle } from './perp-account.tsx';
import { FundsGuide, MoveSheet, useAccountMoves, type FundsMove } from './venue-moves.tsx';

/** How often the account is read again while it shows: nothing here moves it by the second. */
const POLL_MS = 30_000;

/** What the page can say of the orders on a venue that takes none from here yet. */
function OrdersNote({ venue, account }: Readonly<{ venue: PerpVenue; account: VenueAccountResponse }>): JSX.Element {
  const open = account.positions.length;
  return (
    <p className="text-sm text-zinc-500">
      Orders on {venue.name} are not open yet: for now you can move funds in and out and enable trading.
      {open > 0 ? ` Open positions: ${String(open)}, made outside this app.` : ''}
    </p>
  );
}

/**
 * A managed wallet's account on a venue that takes no orders from here yet (Agents 8-3): its value,
 * its trading key, and USDC in and out. With the orders the venue moves to `PerpSection`.
 */
export function VenueAccountSection({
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
  /** The section shows: its account is read again now and then. */
  live: boolean;
  /** What the wallet holds on chain (its portfolio): a deposit is checked against it. */
  holdings: PortfolioResponse['assets'] | undefined;
  /** A deposit or a withdrawal was recorded. */
  onMoved: () => void;
}>): JSX.Element {
  const calls = useVenueApi(tenantId, wallet.id, venue.slug);
  const reload = account.reload;
  usePoll(reload, POLL_MS, live);
  const [open, setOpen] = useState<FundsMove | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = (): void => {
    setOpen(null);
  };
  const { enabling, enable, move } = useAccountMoves({
    calls,
    reload,
    onError: setError,
    onMoved: () => {
      close();
      onMoved();
    },
  });
  const data = account.data;
  return (
    <div className="space-y-5">
      <PerpActions
        venue={venue}
        account={data}
        wallet={wallet}
        status={status}
        actions={{
          busy: enabling,
          onEnable: enable,
          onOpen: (kind) => {
            if (kind !== 'transfer') setOpen(kind);
          },
        }}
      />
      <section className={cn(GLASS, 'space-y-4 p-4 sm:p-6')}>
        <VenueTitle venue={venue} account={data} />
        {account.error === undefined ? null : <Alert tone="error">{errorMessage(account.error)}</Alert>}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {data ? <AccountFigures venue={venue} account={data} /> : null}
        {data ? <FundsGuide venue={venue} account={data} walletName={wallet.name} /> : null}
        {data ? <OrdersNote venue={venue} account={data} /> : null}
      </section>
      {data && open !== null ? (
        <MoveSheet
          move={open}
          venue={venue}
          account={data}
          walletName={wallet.name}
          holdings={holdings}
          onClose={close}
          onMove={(units) => move(open, units)}
        />
      ) : null}
    </div>
  );
}
