'use client';

import type {
  PlaceOrderBody,
  TradeOrderView,
  VenueMarketsResponse,
  VenueAccountResponse,
} from '@defigents/api-contract';
import type { JSX } from 'react';
import { ChartSkeleton } from '@/components/chart-skeleton.tsx';
import { Alert, Button } from '@/components/ui.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { linkedExits } from '@/lib/position.ts';
import { deskLevels } from '@/lib/ticket-form.ts';
import type { ApiData } from '@/lib/use-api-data.ts';
import { useTicket, type Ticket } from '@/lib/use-ticket.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { MarketBar, MarketChart, type LoadCandles } from './market-chart.tsx';
import { enableHint } from './perp-account.tsx';
import { TicketForm } from './ticket-form.tsx';
import { TradeSheet } from './trade.tsx';

/** Where the parts sit: the chart, then what is under it, with the ticket on their right where there is room. */
export const DESK =
  'grid grid-cols-1 gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,1fr)_21rem] 2xl:gap-x-12 2xl:grid-cols-[minmax(0,1fr)_24rem]';
export const UNDER_DESK = 'min-w-0 lg:col-start-1';

/** Enabling trading from the ticket's place, where there is no ticket yet. */
export interface Enabling {
  /** Why it cannot be done now, or nothing. */
  readonly blocked: string | undefined;
  readonly busy: boolean;
  readonly onEnable: () => void;
}

function EnablePanel({ venue, enabling }: Readonly<{ venue: PerpVenue; enabling: Enabling }>): JSX.Element {
  return (
    <div className="space-y-4">
      <p className="text-sm text-sub">{enableHint(venue)}</p>
      {enabling.blocked === undefined ? null : <Alert tone="warning">{enabling.blocked}</Alert>}
      <Button
        className="w-full py-3"
        busy={enabling.busy}
        disabled={enabling.blocked !== undefined}
        onClick={enabling.onEnable}
      >
        {enabling.busy ? 'Enabling…' : 'Enable trading'}
      </Button>
      <p className="text-center text-xs text-mute">You confirm with your passkey.</p>
    </div>
  );
}

interface DeskProps {
  readonly venue: PerpVenue;
  readonly account: VenueAccountResponse;
  readonly orders: readonly TradeOrderView[];
  readonly loadCandles: LoadCandles;
  /** The section shows: only then its chart is read. */
  readonly live: boolean;
  readonly enabling: Enabling;
  readonly onPlace: (body: PlaceOrderBody) => Promise<void>;
  /** A phone asked for the ticket: it opens in a sheet, on the market of the chart. */
  readonly asSheet: boolean;
  readonly onCloseSheet: () => void;
}

/** The market, its price and its candles with the lines of the position and of the order. */
function DeskChart({
  ticket: { form, reading, pickMarket },
  markets,
  stale,
  orders,
  live,
  loadCandles,
}: Readonly<
  Pick<DeskProps, 'orders' | 'live' | 'loadCandles'> & {
    ticket: Ticket;
    markets: VenueMarketsResponse;
    stale: boolean;
  }
>): JSX.Element {
  const position = reading?.position;
  const exits = position === undefined ? [] : linkedExits(position, orders);
  return (
    <div className="min-w-0 space-y-4 lg:col-start-1">
      <MarketBar markets={markets} stale={stale} value={form.market} onChange={pickMarket} />
      {reading !== null && live ? (
        <MarketChart
          market={form.market}
          mark={reading.market.mark}
          levels={deskLevels(form, reading, exits)}
          tall
          loadCandles={loadCandles}
        />
      ) : null}
    </div>
  );
}

/** One state for the chart and the ticket: the market picked is that of both. */
function Desk({
  markets,
  stale,
  venue,
  account,
  orders,
  enabling,
  onPlace,
  asSheet,
  onCloseSheet,
  live,
  loadCandles,
}: DeskProps & Readonly<{ markets: VenueMarketsResponse; stale: boolean }>): JSX.Element {
  const free = account.withdrawable;
  const ticket = useTicket({ venue, markets, free, positions: account.positions }, onPlace);
  return (
    <>
      <DeskChart
        ticket={ticket}
        markets={markets}
        stale={stale}
        orders={orders}
        live={live}
        loadCandles={loadCandles}
      />
      <section
        aria-label="New order"
        className="hidden self-start rounded-2xl border border-line bg-panel p-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:block"
      >
        {account.trading === 'enabled' ? (
          <TicketForm
            ticket={ticket}
            venue={venue}
            markets={markets}
            free={free}
            orders={orders}
            blocked={enabling.blocked}
          />
        ) : (
          <EnablePanel venue={venue} enabling={enabling} />
        )}
      </section>
      {asSheet ? (
        <TradeSheet
          venue={venue}
          markets={markets}
          stale={stale}
          free={free}
          positions={account.positions}
          orders={orders}
          loadCandles={loadCandles}
          start={{ market: ticket.form.market }}
          onClose={onCloseSheet}
          onPlace={onPlace}
        />
      ) : null}
    </>
  );
}

/**
 * The chart of a market and, on a computer, the ticket of a new order beside it (Agents 3-6b), always
 * open; on a phone the same chart, and the ticket in a sheet.
 */
export function PerpDesk({
  markets,
  account,
  ...rest
}: Omit<DeskProps, 'account'> &
  Readonly<{ markets: ApiData<VenueMarketsResponse>; account: ApiData<VenueAccountResponse> }>): JSX.Element | null {
  // The market it opens on is that of a position: the account comes first.
  if (markets.data && account.data) {
    return <Desk {...rest} account={account.data} markets={markets.data} stale={markets.error !== undefined} />;
  }
  if (markets.error !== undefined) {
    return (
      <div className="lg:col-start-1">
        <Alert tone="error">{errorMessage(markets.error)}</Alert>
      </div>
    );
  }
  if (account.data === undefined && account.error !== undefined) return null;
  return (
    <div className="lg:col-start-1">
      <ChartSkeleton size="tall" />
    </div>
  );
}
