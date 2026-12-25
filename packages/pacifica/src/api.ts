import { compareDecimals, decimal, type DecimalString } from '@defigents/core';
import { z } from 'zod';
import { Decimal, PACIFICA_CREDITS, PacificaReader, type PacificaReaderOptions } from './reader.ts';

/**
 * Pacifica's accounts and markets as Agents reads them (Agents 8-3): an account, its positions and
 * settings, its value over time, the markets and their prices.
 */

const ZERO = decimal('0');

const Account = z.object({
  /** Deposits plus everything realized: it changes with every trade, funding payment and transfer. */
  balance: Decimal,
  account_equity: Decimal,
  available_to_withdraw: Decimal,
  total_margin_used: Decimal,
  positions_count: z.number().int().nonnegative(),
});

const Position = z.object({
  symbol: z.string().min(1),
  side: z.enum(['bid', 'ask']),
  amount: Decimal,
  entry_price: Decimal,
  liquidation_price: Decimal.nullable(),
});
const MarketSettings = z.object({ symbol: z.string(), isolated: z.boolean(), leverage: z.number().int() });
const Settings = z.object({ margin_settings: z.array(MarketSettings) });
const Market = z.object({
  symbol: z.string().min(1),
  tick_size: Decimal,
  lot_size: Decimal,
  max_leverage: z.number().int().positive(),
  /** Smallest order in USDC. */
  min_order_size: Decimal,
  instrument_type: z.string(),
});
const Price = z.object({
  symbol: z.string(),
  mark: Decimal,
  /** Traded in the last day, in USDC. */
  volume_24h: Decimal,
  timestamp: z.number().int().positive(),
});
const ValuePoint = z.object({ account_equity: Decimal, timestamp: z.number().int().positive() });

const answer = <T extends z.ZodType>(data: T) => z.object({ success: z.literal(true), data });

export type RawAccount = z.infer<typeof Account>;
export type RawPosition = z.infer<typeof Position>;
export type RawMarketSettings = z.infer<typeof MarketSettings>;
export type RawMarket = z.infer<typeof Market>;
export type RawPrice = z.infer<typeof Price>;
export type RawValuePoint = z.infer<typeof ValuePoint>;

/** Zero or less: the account would survive any price (its margin covers the whole position). */
export function liquidationPriceOf(position: Pick<RawPosition, 'liquidation_price'>): DecimalString | null {
  const price = position.liquidation_price;
  return price !== null && compareDecimals(price, ZERO) > 0 ? price : null;
}

export type PacificaApiOptions = PacificaReaderOptions;

export class PacificaApi {
  readonly #reader: PacificaReader;

  constructor(options: PacificaApiOptions) {
    this.#reader = new PacificaReader(options);
  }

  /** Null for an address that never deposited. */
  async account(account: string): Promise<RawAccount | null> {
    const found = await this.#reader.find({
      path: '/account',
      query: { account },
      schema: answer(Account),
      what: 'account',
    });
    return found?.data ?? null;
  }

  async positions(account: string): Promise<RawPosition[]> {
    const schema = answer(z.array(Position));
    return (await this.#reader.read({ path: '/positions', query: { account }, schema, what: 'positions' })).data;
  }

  /**
   * The margin mode and leverage of each market the account changed; the others are cross, at the
   * market's highest leverage.
   */
  async settings(account: string): Promise<ReadonlyMap<string, RawMarketSettings>> {
    const { data } = await this.#reader.read({
      path: '/account/settings',
      query: { account },
      schema: answer(Settings),
      what: 'settings',
    });
    return new Map(data.margin_settings.map((s) => [s.symbol, s]));
  }

  async markets(): Promise<RawMarket[]> {
    return (await this.#reader.read({ path: '/info', schema: answer(z.array(Market)), what: 'markets' })).data;
  }

  async prices(): Promise<RawPrice[]> {
    const { data } = await this.#reader.read({
      path: '/info/prices',
      schema: answer(z.array(Price)),
      what: 'prices',
      credits: PACIFICA_CREDITS.prices,
    });
    return data;
  }

  /** What the account was worth over the last thirty days, a point every few hours. */
  async values(account: string): Promise<RawValuePoint[]> {
    const { data } = await this.#reader.read({
      path: '/portfolio',
      query: { account, time_range: '30d' },
      schema: answer(z.array(ValuePoint)),
      what: 'values',
      credits: PACIFICA_CREDITS.history,
    });
    return data;
  }
}
