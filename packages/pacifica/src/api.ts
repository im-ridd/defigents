import { compareDecimals, decimal, type DecimalString, type VenueCandleInterval } from '@defigents/core';
import { Recent, systemClock, type Clock } from '@defigents/providers';
import { z } from 'zod';
import { Decimal, PACIFICA_CREDITS, PacificaReader, type PacificaReaderOptions } from './reader.ts';

/**
 * Pacifica's accounts and markets as Agents reads them (Agents 8-3): an account, its positions and
 * settings, its value over time, the markets and their prices.
 */

const ZERO = decimal('0');
/** The markets hardly change; their prices are asked for by several at once (the account, the ticket). */
const MARKETS_FOR_MS = 10 * 60_000;
const PRICES_FOR_MS = 2000;

const Account = z.object({
  /** Deposits plus everything realized: it changes with every trade, funding payment and transfer. */
  balance: Decimal,
  account_equity: Decimal,
  available_to_withdraw: Decimal,
  total_margin_used: Decimal,
  positions_count: z.number().int().nonnegative(),
});

const Position = z.object({
  /** Another one each time a position opens. */
  id: z.uuid().nullish(),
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
/** A candle made of trades; `t` is when it starts. */
const Candle = z.object({ t: z.number().int().positive(), o: Decimal, h: Decimal, l: Decimal, c: Decimal });
/** The rate paid at an hour, for one hour, as a ratio of the position; `created_at` is when. */
const FundingPaid = z.object({ funding_rate: Decimal, created_at: z.number().int().positive() });
/** A change of the balance that is no trade: `deposit`, `withdraw`, a transfer between accounts… */
const BalanceEvent = z.object({ amount: Decimal, event_type: z.string(), created_at: z.number().int().positive() });
const ValuePoint = z.object({ account_equity: Decimal, timestamp: z.number().int().positive() });

const answer = <T extends z.ZodType>(data: T) => z.object({ success: z.literal(true), data });

export type RawAccount = z.infer<typeof Account>;
export type RawPosition = z.infer<typeof Position>;
export type RawMarketSettings = z.infer<typeof MarketSettings>;
export type RawMarket = z.infer<typeof Market>;
export type RawPrice = z.infer<typeof Price>;
export type RawCandle = z.infer<typeof Candle>;
export type RawFundingPaid = z.infer<typeof FundingPaid>;
export type RawBalanceEvent = z.infer<typeof BalanceEvent>;
export type RawValuePoint = z.infer<typeof ValuePoint>;

/** Zero or less: the account would survive any price (its margin covers the whole position). */
export function liquidationPriceOf(position: Pick<RawPosition, 'liquidation_price'>): DecimalString | null {
  const price = position.liquidation_price;
  return price !== null && compareDecimals(price, ZERO) > 0 ? price : null;
}

/** Enough for the deposits of the last hours: older ones are not asked for. */
const BALANCE_EVENTS = 50;

export interface PacificaApiOptions extends PacificaReaderOptions {
  readonly clock?: Clock | undefined;
}

export class PacificaApi {
  readonly #reader: PacificaReader;
  readonly #markets: Recent<readonly RawMarket[]>;
  readonly #prices: Recent<readonly RawPrice[]>;

  constructor(options: PacificaApiOptions) {
    const clock = options.clock ?? systemClock;
    this.#reader = new PacificaReader(options);
    this.#markets = new Recent(() => this.#readMarkets(), MARKETS_FOR_MS, clock);
    this.#prices = new Recent(() => this.#readPrices(), PRICES_FOR_MS, clock);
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

  /** Every market, read again after ten minutes. */
  markets(): Promise<readonly RawMarket[]> {
    return this.#markets.get();
  }

  /** Every market's price, at most two seconds old. */
  prices(): Promise<readonly RawPrice[]> {
    return this.#prices.get();
  }

  async #readMarkets(): Promise<readonly RawMarket[]> {
    return (await this.#reader.read({ path: '/info', schema: answer(z.array(Market)), what: 'markets' })).data;
  }

  async #readPrices(): Promise<readonly RawPrice[]> {
    const { data } = await this.#reader.read({
      path: '/info/prices',
      schema: answer(z.array(Price)),
      what: 'prices',
      credits: PACIFICA_CREDITS.prices,
    });
    return data;
  }

  /** The candles that start between the two times, in milliseconds. */
  async candles(symbol: string, interval: VenueCandleInterval, from: number, to: number): Promise<RawCandle[]> {
    const { data } = await this.#reader.read({
      path: '/kline',
      query: { symbol, interval, start_time: from, end_time: to },
      schema: answer(z.array(Candle)),
      what: 'candles',
      credits: PACIFICA_CREDITS.candles,
    });
    return data;
  }

  /** The market's latest funding rates, one an hour, the newest first. */
  async fundingRates(symbol: string, limit: number): Promise<RawFundingPaid[]> {
    const { data } = await this.#reader.read({
      path: '/funding_rate/history',
      query: { symbol, limit },
      schema: answer(z.array(FundingPaid)),
      what: 'funding history',
      credits: PACIFICA_CREDITS.history,
    });
    return data;
  }

  /** The account's latest changes of balance besides trades, the newest first; none for an unknown address. */
  async balanceEvents(account: string): Promise<RawBalanceEvent[]> {
    const found = await this.#reader.find({
      path: '/account/balance/history',
      query: { account, limit: BALANCE_EVENTS },
      schema: answer(z.array(BalanceEvent)),
      what: 'balance history',
      credits: PACIFICA_CREDITS.history,
    });
    return found?.data ?? [];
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
