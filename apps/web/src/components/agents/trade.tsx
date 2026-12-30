'use client';

import type { PlaceOrderBody, TradeOrderView, VenueMarketsResponse, VenuePositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { ticketLevels, type TicketForm as Form } from '@/lib/ticket-form.ts';
import { useTicket } from '@/lib/use-ticket.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { MarketBar, MarketChart, type LoadCandles } from './market-chart.tsx';
import { TicketForm } from './ticket-form.tsx';

/**
 * A new order in a sheet, with its market and chart: on phones, where the page has no room for the
 * ticket beside the chart, and for a trade idea.
 */
export function TradeSheet({
  venue,
  markets,
  stale = false,
  free,
  positions,
  orders,
  loadCandles,
  start,
  onClose,
  onPlace,
}: Readonly<{
  venue: PerpVenue;
  markets: VenueMarketsResponse;
  /** The last reading of the markets failed: their prices are not those of now. */
  stale?: boolean;
  loadCandles: LoadCandles;
  /** The account's free margin (withdrawable), in USDC; null while unknown. */
  free: string | null;
  /** The open positions: an order against one needs no margin for the part it closes. */
  positions: readonly VenuePositionView[];
  /** The wallet's orders: the exits of the open positions are among them. */
  orders: readonly TradeOrderView[];
  /** What it is filled in with at first; every field can still be changed. */
  start?: Partial<Form> | undefined;
  onClose: () => void;
  onPlace: (body: PlaceOrderBody) => Promise<void>;
}>): JSX.Element {
  const ticket = useTicket({ venue, markets, free, positions }, onPlace, start);
  const { form, reading } = ticket;
  return (
    <Sheet open onClose={onClose} title={reading === null ? 'Trade' : `Trade on ${venue.name}`}>
      <div className="space-y-4">
        {reading === null ? null : (
          <>
            <MarketBar markets={markets} stale={stale} value={form.market} onChange={ticket.pickMarket} />
            <MarketChart
              market={form.market}
              mark={reading.market.mark}
              levels={ticketLevels(form, reading)}
              loadCandles={loadCandles}
            />
          </>
        )}
        <TicketForm ticket={ticket} venue={venue} markets={markets} free={free} orders={orders} />
      </div>
    </Sheet>
  );
}
