'use client';

import type { PlaceOrderBody } from '@defigents/api-contract';
import { useState } from 'react';
import { errorMessage } from './passkeys.ts';
import {
  bodyOf,
  EMPTY_FORM,
  firstMarket,
  onMarket,
  openMarkets,
  readTicket,
  type TicketContext,
  type TicketForm,
  type TicketReading,
} from './ticket-form.ts';

/** An order being written: what is typed, what it reads as, and the way to send it. */
export interface Ticket {
  readonly form: TicketForm;
  /** Null when its market cannot be traded. */
  readonly reading: TicketReading | null;
  readonly patch: (change: Partial<TicketForm>) => void;
  readonly pickMarket: (market: string) => void;
  readonly submit: () => void;
  readonly busy: boolean;
  readonly error: string | null;
  /** The last order left, and nothing was typed since. */
  readonly sent: boolean;
}

/**
 * The state of an order ticket. `start` is what it is filled in with at first; every field can still
 * be changed. Once an order is sent the ticket is empty again, on the same market and side.
 */
export function useTicket(
  context: TicketContext,
  onPlace: (body: PlaceOrderBody) => Promise<void>,
  start?: Partial<TicketForm>,
): Ticket {
  const [form, setForm] = useState<TicketForm>(() => ({ ...EMPTY_FORM, market: firstMarket(context), ...start }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const reading = readTicket(form, context);
  const patch = (change: Partial<TicketForm>): void => {
    setSent(false);
    setForm((previous) => ({ ...previous, ...change }));
  };
  const pickMarket = (market: string): void => {
    const chosen = openMarkets(context.markets).find((m) => m.market === market);
    const there = context.positions.find((p) => p.market === market);
    setSent(false);
    setForm((previous) => ({ ...previous, ...onMarket(previous, market, chosen, there) }));
  };
  const submit = (): void => {
    if (!reading?.frame) return;
    const body = bodyOf(form, reading.draft, reading.frame);
    if (body === null) return;
    setBusy(true);
    setError(null);
    onPlace(body)
      .then(() => {
        // Never the same order again with a second press.
        setForm((previous) => ({ ...EMPTY_FORM, market: previous.market, side: previous.side }));
        setSent(true);
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { form, reading, patch, pickMarket, submit, busy, error, sent };
}
