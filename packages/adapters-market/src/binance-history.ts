import {
  binancePerpSymbol,
  HYPERLIQUID,
  parseAssetId,
  perpAssetId,
  perpCoin,
  type AssetId,
  type FundingHistoryProvider,
  type FundingHistoryRequest,
  type FundingRate,
  type MarketCandle,
  type MarketCandleProvider,
  type MarketCandleRequest,
} from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { BINANCE_FUTURES_API_URL } from './binance-futures.ts';
import { DecimalText, EpochMs, perHour, readJson } from './shared.ts';

/**
 * The years before Hyperliquid (Agents 4-4, ADR 0044): the same coin's USDT perpetual on Binance
 * futures stands for a Hyperliquid perp in the strategies' history, its candles and its funding.
 * Public data without a key. Prices are in USDT, not USDC: the backtest says which source it used.
 */

/** Klines a request returns: 1000 weighs 5, more weighs 10 (Binance's table). */
const KLINES_PER_REQUEST = 1000;
/** Fundings a request returns at most. */
const FUNDINGS_PER_REQUEST = 1000;
/**
 * Hours one funding request covers: 1000 settlements are 1000 hours even for a contract paid every
 * hour, less the margin read around the window.
 */
const FUNDING_HOURS = 900;
/** Read around the window: the settlement before tells the interval, the one after pays the last hours. */
const LONGEST_INTERVAL_HOURS = 8;
const HOUR_MS = 3_600_000;

/** [open time, open, high, low, close, volume, …the rest]. */
const Kline = z.tuple([EpochMs, DecimalText, DecimalText, DecimalText, DecimalText, DecimalText]).rest(z.unknown());
const Klines = z.array(Kline);
const Fundings = z.array(z.object({ fundingTime: EpochMs, fundingRate: DecimalText }));

export interface BinanceHistoryOptions {
  readonly http: HttpClient;
}

/** The window of BTC recorded in the fixtures: ten days of 4-hour candles, three days of funding. */
export const BINANCE_HISTORY_SAMPLE = {
  candles: {
    market: perpAssetId(HYPERLIQUID, 'BTC'),
    interval: '4h',
    from: new Date('2021-01-01T00:00:00Z'),
    to: new Date('2021-01-10T20:00:00Z'),
  },
  funding: {
    market: perpAssetId(HYPERLIQUID, 'BTC'),
    from: new Date('2021-01-01T00:00:00Z'),
    to: new Date('2021-01-03T23:00:00Z'),
  },
} as const satisfies { candles: MarketCandleRequest; funding: FundingHistoryRequest };

/** The Binance symbol standing for a Hyperliquid perp, or undefined for any other market. */
function symbolOf(market: AssetId): string | undefined {
  const parts = parseAssetId(market);
  if (parts.chainId !== HYPERLIQUID || parts.assetNamespace !== 'perp') return undefined;
  return binancePerpSymbol(perpCoin(market));
}

/** Candles of a Hyperliquid perp's twin on Binance futures. */
export class BinancePerpCandles implements MarketCandleProvider {
  readonly id = 'binance-perp-candles';
  readonly source = 'binance';
  readonly maxCandles = KLINES_PER_REQUEST;
  readonly #http: HttpClient;

  constructor(options: BinanceHistoryOptions) {
    this.#http = options.http;
  }

  supports(market: AssetId): boolean {
    return symbolOf(market) !== undefined;
  }

  async marketCandles(request: MarketCandleRequest): Promise<readonly MarketCandle[]> {
    const symbol = symbolOf(request.market);
    if (symbol === undefined) return [];
    const query = new URLSearchParams({
      symbol,
      interval: request.interval,
      startTime: String(request.from.getTime()),
      endTime: String(request.to.getTime()),
      limit: String(KLINES_PER_REQUEST),
    });
    const rows = await readJson(this.#http, `${BINANCE_FUTURES_API_URL}/klines?${query.toString()}`, Klines, 'klines');
    return rows
      .map(([start, open, high, low, close, volume]) => ({ start: new Date(start), open, high, low, close, volume }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  }
}

/** A settlement at the hour it was paid, with the hours since the one before. */
interface Settlement {
  readonly paidAt: number;
  readonly rate: FundingRate['rate'];
  readonly hours: number;
}

/**
 * Each settlement with the hours it paid for: the time since the settlement before; the first of
 * the answer takes the next one's (or 8 hours, Binance's usual, when alone).
 */
function settlements(rows: readonly { fundingTime: number; fundingRate: FundingRate['rate'] }[]): Settlement[] {
  const times = rows.map((r) => Math.round(r.fundingTime / HOUR_MS) * HOUR_MS);
  const gap = (i: number): number | undefined => {
    const now = times[i];
    const before = times[i - 1];
    return now === undefined || before === undefined ? undefined : (now - before) / HOUR_MS;
  };
  return rows.flatMap((row, i) => {
    const hours = gap(i) ?? gap(i + 1) ?? LONGEST_INTERVAL_HOURS;
    const paidAt = times[i];
    return paidAt === undefined || !Number.isInteger(hours) || hours <= 0
      ? []
      : [{ paidAt, rate: row.fundingRate, hours }];
  });
}

/**
 * The funding a Hyperliquid perp's twin paid on Binance futures, spread over the hours each
 * settlement paid for (every 8 hours for the majors), per hour as in the market series.
 */
export class BinanceFundingHistory implements FundingHistoryProvider {
  readonly id = 'binance-funding-history';
  readonly venue = 'binance';
  readonly maxHours = FUNDING_HOURS;
  readonly #http: HttpClient;

  constructor(options: BinanceHistoryOptions) {
    this.#http = options.http;
  }

  supports(market: AssetId): boolean {
    return symbolOf(market) !== undefined;
  }

  async fundingHistory(request: FundingHistoryRequest): Promise<readonly FundingRate[]> {
    const symbol = symbolOf(request.market);
    if (symbol === undefined) return [];
    const from = request.from.getTime();
    const to = request.to.getTime();
    const margin = LONGEST_INTERVAL_HOURS * HOUR_MS;
    const query = new URLSearchParams({
      symbol,
      startTime: String(from - margin),
      endTime: String(to + margin + HOUR_MS),
      limit: String(FUNDINGS_PER_REQUEST),
    });
    const rows = await readJson(
      this.#http,
      `${BINANCE_FUTURES_API_URL}/fundingRate?${query.toString()}`,
      Fundings,
      'fundings',
    );
    const out = new Map<number, FundingRate>();
    for (const { paidAt, rate, hours } of settlements(rows)) {
      const hourly = perHour(rate, hours);
      if (hourly === undefined) continue;
      for (let h = hours; h >= 1; h -= 1) {
        const at = paidAt - h * HOUR_MS;
        if (at >= from && at <= to) out.set(at, { at: new Date(at), rate: hourly });
      }
    }
    return [...out.values()].sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}
