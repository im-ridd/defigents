import { z } from 'zod';
import { Decimal, PACIFICA_CREDITS, PacificaReader, type PacificaReaderOptions } from './reader.ts';

/**
 * An account's orders, trades and funding on Pacifica, as the engine reads them (Agents 8-4). Past
 * ones come in pages of a hundred, newest first; anyone may read them, with the account's address.
 */

export const PACIFICA_PAGE = 100;

const id = z.number().int().positive();
const time = z.number().int().positive();
const side = z.enum(['bid', 'ask']);

const OpenOrder = z.object({
  order_id: id,
  client_order_id: z.string().nullish(),
  symbol: z.string().min(1),
  side,
  /** Zero for a stop that becomes a market order. */
  price: Decimal,
  /** Zero for an exit that covers the whole position. */
  initial_amount: Decimal,
  filled_amount: Decimal,
  stop_price: Decimal.nullish(),
  reduce_only: z.boolean(),
  created_at: time,
});

/** One line per order, however many events it had. */
const PastOrder = z.object({
  order_id: id,
  client_order_id: z.string().nullish(),
  symbol: z.string().min(1),
  side,
  amount: Decimal,
  filled_amount: Decimal,
  order_status: z.string(),
  stop_price: Decimal.nullish(),
  reduce_only: z.boolean(),
  reason: z.string().nullish(),
  created_at: time,
  updated_at: time,
});

/** One line per event of an order: placed, filled in part, cancelled... */
const OrderEvent = z.object({
  history_id: id,
  order_id: id,
  symbol: z.string().min(1),
  side,
  initial_amount: Decimal,
  /** Filled so far. */
  filled_amount: Decimal,
  event_type: z.string(),
  order_status: z.string(),
  created_at: time,
});

const Trade = z.object({
  history_id: id,
  order_id: id,
  client_order_id: z.string().nullish(),
  symbol: z.string().min(1),
  side: z.enum(['open_long', 'open_short', 'close_long', 'close_short']),
  amount: Decimal,
  price: Decimal,
  fee: Decimal,
  /** The profit booked, with the fee taken away. */
  pnl: Decimal,
  cause: z.string(),
  created_at: time,
});

const Funding = z.object({
  history_id: id,
  symbol: z.string().min(1),
  /** Of the position: `bid` long, `ask` short. */
  side,
  amount: Decimal,
  /** Positive when received. */
  payout: Decimal,
  rate: Decimal,
  created_at: time,
});

/**
 * A trailing stop (ADR 0058): one of the venue's strategies. What it is doing (`state`) is only used
 * to show it: a shape never seen is read as nothing known.
 */
const TrailingStop = z.object({
  strategy_id: z.uuid(),
  lifecycle: z.string(),
  definition: z.object({
    params: z.object({
      symbol: z.string().min(1),
      side,
      amount: Decimal.nullish(),
      trail_bps: z.number().int().nullish(),
      trail_value: Decimal.nullish(),
      activation_price: Decimal.nullish(),
      reduce_only: z.boolean(),
    }),
  }),
  state: z
    .object({
      activated: z.boolean().nullish(),
      /** The best price seen. */
      anchor: Decimal.nullish(),
      /** Where it fires. */
      trigger: Decimal.nullish(),
      execution: z.object({ filled: Decimal.nullish() }).nullish(),
    })
    .nullish()
    .catch(null),
  terminal_reason: z.string().nullish(),
  /** The market order it left once it fired. */
  owned_orders: z.array(z.object({ order_id: id })).nullish(),
  created_at_ms: time,
});

const answer = <T extends z.ZodType>(data: T) => z.object({ success: z.literal(true), data });
const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({
    success: z.literal(true),
    data: z.array(item),
    next_cursor: z.string().nullish(),
    has_more: z.boolean().nullish(),
  });

export type RawOpenOrder = z.infer<typeof OpenOrder>;
export type RawPastOrder = z.infer<typeof PastOrder>;
export type RawOrderEvent = z.infer<typeof OrderEvent>;
export type RawTrade = z.infer<typeof Trade>;
export type RawFunding = z.infer<typeof Funding>;
export type RawTrailingStop = z.infer<typeof TrailingStop>;

interface RawPage<T> {
  readonly data: T[];
  readonly next_cursor?: string | null | undefined;
  readonly has_more?: boolean | null | undefined;
}

/** Pages read at most in one go: a thousand items. */
const MAX_PAGES = 10;

/** Items read back in time from now, newest first: all of those created at or after `since`. */
export interface Past<T> {
  readonly items: readonly T[];
  /** Zero when there is nothing older. */
  readonly since: number;
}

async function backTo<T extends { created_at: number }>(
  since: number,
  read: (cursor: string | undefined) => Promise<RawPage<T>>,
): Promise<Past<T>> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, next_cursor, has_more } = await read(cursor);
    items.push(...data);
    const oldest = data.at(-1);
    if (oldest === undefined || has_more !== true || !next_cursor) return { items, since: 0 };
    if (oldest.created_at < since) return { items, since: oldest.created_at };
    cursor = next_cursor;
  }
  return { items, since };
}

export class PacificaOrdersApi {
  readonly #reader: PacificaReader;

  constructor(options: PacificaReaderOptions) {
    this.#reader = new PacificaReader(options);
  }

  async open(account: string): Promise<RawOpenOrder[]> {
    const schema = answer(z.array(OpenOrder));
    return (await this.#reader.read({ path: '/orders', query: { account }, schema, what: 'orders' })).data;
  }

  /** The trailing stops that have not finished. */
  trailingStops(account: string): Promise<RawTrailingStop[]> {
    return this.#strategies('/order_strategies', account, PACIFICA_CREDITS.plain);
  }

  /** The last trailing stops that finished, whatever the end. */
  pastTrailingStops(account: string): Promise<RawTrailingStop[]> {
    return this.#strategies('/order_strategies/history', account, PACIFICA_CREDITS.history);
  }

  /** One trailing stop of the account by its id; null when the venue does not know it. */
  async trailingStop(account: string, strategyId: string): Promise<RawTrailingStop | null> {
    const found = await this.#reader.find({
      path: `/order_strategies/${encodeURIComponent(strategyId)}`,
      query: { account },
      schema: answer(TrailingStop),
      what: 'trailing stop',
    });
    return found?.data ?? null;
  }

  async #strategies(path: string, account: string, credits: number): Promise<RawTrailingStop[]> {
    const { data } = await this.#reader.read({
      path,
      query: { account, type: 'trailing_stop', limit: PACIFICA_PAGE },
      schema: answer(z.object({ strategies: z.array(TrailingStop) })),
      what: 'trailing stops',
      credits,
    });
    return data.strategies;
  }

  /** Orders placed since then or a little before, open ones too: one page or more. */
  past(account: string, since: number): Promise<Past<RawPastOrder>> {
    return this.#pages('/orders/history', PastOrder, { account }, since);
  }

  /** What happened to one order, newest first; empty when the venue does not know it. */
  async events(orderId: string): Promise<RawOrderEvent[]> {
    const found = await this.#reader.find({
      path: '/orders/history_by_id',
      query: { order_id: orderId },
      schema: answer(z.array(OrderEvent)),
      what: 'order',
      credits: PACIFICA_CREDITS.history,
    });
    return (found?.data ?? []).sort((a, b) => b.history_id - a.history_id);
  }

  /** At or after `since`, newest first. */
  async trades(account: string, since: number): Promise<RawTrade[]> {
    const { items } = await this.#pages('/trades/history', Trade, { account, start_time: since }, since);
    return items.filter((t) => t.created_at >= since);
  }

  /** At or after `since`, newest first. */
  async funding(account: string, since: number): Promise<RawFunding[]> {
    const { items } = await this.#pages('/funding/history', Funding, { account }, since);
    return items.filter((p) => p.created_at >= since);
  }

  #pages<T extends { created_at: number }>(
    path: string,
    item: z.ZodType<T>,
    query: Readonly<Record<string, string | number>>,
    since: number,
  ): Promise<Past<T>> {
    return backTo(since, (cursor) =>
      this.#reader.read({
        path,
        query: { ...query, limit: PACIFICA_PAGE, cursor },
        schema: pageOf(item),
        what: 'history',
        credits: PACIFICA_CREDITS.history,
      }),
    );
  }
}
