'use client';

import type { PlaceOrderBody, TradeOrderView, VenueMarketsResponse, VenuePositionView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { linkedExits } from '@/lib/position.ts';
import { ticketLevels, type TicketForm as Form } from '@/lib/ticket-form.ts';
import { useTicket } from '@/lib/use-ticket.ts';
import type { PerpVenue } from '@/lib/venues.ts';
import { MarketBar, MarketChart, type LoadCandles } from './market-chart.tsx';
import { TicketForm } from './ticket-form.tsx';

/**
 * A new order (Agents 3-6b), of a wallet or of a trade idea: its market, the chart with the lines of
 * the position and of the order, and the ticket, under the chart on a phone and beside it on a computer.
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
  blocked,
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
  /** Why no order can leave now, or nothing. */
  blocked?: string | undefined;
  onClose: () => void;
  onPlace: (body: PlaceOrderBody) => Promise<void>;
}>): JSX.Element {
  const ticket = useTicket({ venue, markets, free, positions }, onPlace, start);
  const { form, reading } = ticket;
  const position = reading?.position;
  const exits = position === undefined ? [] : linkedExits(position, orders);
  return (
    <Sheet open wide="chart" onClose={onClose} title={reading === null ? 'Trade' : `Trade on ${venue.name}`}>
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        {reading === null ? null : (
          // The chart stays in view while the ticket, longer than it, scrolls.
          <div className="min-w-0 space-y-4 self-start lg:sticky lg:top-18">
            <MarketBar markets={markets} stale={stale} value={form.market} onChange={ticket.pickMarket} />
            <MarketChart
              market={form.market}
              mark={reading.market.mark}
              levels={ticketLevels(form, reading, exits)}
              loadCandles={loadCandles}
            />
          </div>
        )}
        <div className="min-w-0 lg:col-start-2">
          <TicketForm ticket={ticket} venue={venue} markets={markets} free={free} orders={orders} blocked={blocked} />
        </div>
      </div>
    </Sheet>
  );
}
