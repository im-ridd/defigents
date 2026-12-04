import {
  cexChainId,
  compareDecimals,
  decimalFromNumber,
  parseAssetId,
  type AssetId,
  type Candle,
  type CandleInterval,
  type CandleProvider,
  type CandleRequest,
  type ChartAsset,
  type DecimalString,
  type ExchangeId,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { BINANCE_API } from './binance.ts';
import { BYBIT_API } from './bybit.ts';
import { exchangeDecimal, invalid, QUOTE } from './common.ts';
import { HTX_API } from './htx.ts';
import { OKX_API } from './okx.ts';

const STEP_MS: Readonly<Record<CandleInterval, number>> = { '1h': 3_600_000, '1d': 86_400_000 };

export interface ExchangeCandlesOptions {
  /** Must be the exchange's gate's client (public market data, no key). */
  readonly http: HttpClient;
}

/** A candle from the exchange's texts; undefined when a figure is missing or out of order. */
export function candleOf(start: number, figures: readonly (string | undefined)[]): Candle | undefined {
  const [open, high, low, close] = figures.map((f) => exchangeDecimal(f));
  if (open === undefined || high === undefined || low === undefined || close === undefined) return undefined;
  if (!Number.isSafeInteger(start) || compareDecimals(low, high) > 0) return undefined;
  return { start: new Date(start), open, high, low, close };
}

/**
 * Price candles of the coins held on an exchange (the coin page's chart), from the exchange's own
 * public market data: the coin's market against USDT, which the exchange surely lists since the
 * coin is held there. One request per coin; a coin without a USDT market is left out.
 */
export abstract class ExchangeCandles implements CandleProvider {
  abstract readonly id: string;
  readonly maxCandles = 1000;
  protected abstract readonly exchange: ExchangeId;
  protected readonly http: HttpClient;

  constructor(options: ExchangeCandlesOptions) {
    this.http = options.http;
  }

  /** Oldest first, starting at `from` or later, at most `count`. */
  protected abstract read(symbol: string, interval: CandleInterval, from: Date, count: number): Promise<Candle[]>;

  supports(asset: ChartAsset): boolean {
    const { chainId, assetReference } = parseAssetId(asset.asset);
    // USDT is the quote: a dollar, no market of its own.
    return chainId === cexChainId(this.exchange) && assetReference !== QUOTE;
  }

  async getCandles(request: CandleRequest): Promise<ReadonlyMap<AssetId, readonly Candle[]>> {
    const out = new Map<AssetId, readonly Candle[]>();
    const count = Math.max(1, Math.min(request.count, this.maxCandles));
    const from = request.from.getTime() - STEP_MS[request.interval];
    for (const asset of request.assets.filter((a) => this.supports(a))) {
      const symbol = parseAssetId(asset.asset).assetReference;
      let candles: Candle[];
      try {
        candles = await this.read(symbol, request.interval, request.from, count);
      } catch (error) {
        // No such market on this exchange: the other coins are still read.
        if (error instanceof ProviderError && error.kind === 'rejected') continue;
        throw error;
      }
      const kept = ascending(candles.filter((c) => c.start.getTime() >= from)).slice(-count);
      if (kept.length > 0) out.set(asset.asset, kept);
    }
    return out;
  }
}

/** Oldest first, one candle per start. */
function ascending(candles: readonly Candle[]): Candle[] {
  const byStart = new Map(candles.map((c) => [c.start.getTime(), c]));
  return [...byStart.values()].toSorted((a, b) => a.start.getTime() - b.start.getTime());
}

const BinanceKlines = z.array(
  z.tuple([z.number().int(), z.string(), z.string(), z.string(), z.string()]).rest(z.unknown()),
);

/** Binance `/api/v3/klines` from `from`, up to 1000 a request. */
export class BinanceExchangeCandles extends ExchangeCandles {
  readonly id = 'binance-exchange-candles';
  protected readonly exchange = 'binance' as const;

  protected async read(symbol: string, interval: CandleInterval, from: Date, count: number): Promise<Candle[]> {
    const query = new URLSearchParams({
      symbol: `${symbol}${QUOTE}`,
      interval,
      startTime: String(from.getTime()),
      limit: String(count),
    });
    const parsed = BinanceKlines.safeParse(
      await this.http.json({ url: `${BINANCE_API}/api/v3/klines?${query.toString()}` }),
    );
    if (!parsed.success) throw invalid(this.http, 'klines');
    return parsed.data.flatMap(([start, open, high, low, close]) => candleOf(start, [open, high, low, close]) ?? []);
  }
}

const BybitKlines = z.object({
  retCode: z.number().int(),
  result: z.object({ list: z.array(z.array(z.string())).nullish() }).nullish(),
});
const BYBIT_INTERVALS: Readonly<Record<CandleInterval, string>> = { '1h': '60', '1d': 'D' };

/** Bybit `/v5/market/kline` (spot) from `from`, up to 1000 a request, newest first. */
export class BybitExchangeCandles extends ExchangeCandles {
  readonly id = 'bybit-exchange-candles';
  protected readonly exchange = 'bybit' as const;

  protected async read(symbol: string, interval: CandleInterval, from: Date, count: number): Promise<Candle[]> {
    const query = new URLSearchParams({
      category: 'spot',
      symbol: `${symbol}${QUOTE}`,
      interval: BYBIT_INTERVALS[interval],
      start: String(from.getTime()),
      limit: String(count),
    });
    const parsed = BybitKlines.safeParse(
      await this.http.json({ url: `${BYBIT_API}/v5/market/kline?${query.toString()}` }),
    );
    if (!parsed.success) throw invalid(this.http, 'klines');
    // 10001: no such symbol.
    if (parsed.data.retCode !== 0)
      throw new ProviderError(this.http.service, 'rejected', `error ${String(parsed.data.retCode)}`);
    return (parsed.data.result?.list ?? []).flatMap(([start, ...figures]) => candleOf(Number(start), figures) ?? []);
  }
}

const OkxCandlesAnswer = z.object({ code: z.string(), data: z.array(z.array(z.string())).nullish() });
const OKX_BARS: Readonly<Record<CandleInterval, string>> = { '1h': '1H', '1d': '1Dutc' };
/** OKX answers at most this many recent candles a request: older ones by paging back. */
const OKX_PAGE = 300;

/** OKX `/api/v5/market/candles` (UTC days), newest first, paged back until `from`. */
export class OkxExchangeCandles extends ExchangeCandles {
  readonly id = 'okx-exchange-candles';
  protected readonly exchange = 'okx' as const;
  readonly #pageSize: number;

  constructor(options: ExchangeCandlesOptions & { readonly pageSize?: number | undefined }) {
    super(options);
    this.#pageSize = options.pageSize ?? OKX_PAGE;
  }

  protected async read(symbol: string, interval: CandleInterval, from: Date, count: number): Promise<Candle[]> {
    const candles: Candle[] = [];
    let olderThan: number | undefined;
    while (candles.length < count) {
      const page = await this.#page(symbol, interval, Math.min(this.#pageSize, count - candles.length), olderThan);
      candles.push(...page);
      const oldest = page.at(-1)?.start.getTime();
      if (page.length === 0 || oldest === undefined || oldest <= from.getTime()) break;
      olderThan = oldest;
    }
    return candles;
  }

  async #page(symbol: string, interval: CandleInterval, limit: number, after: number | undefined): Promise<Candle[]> {
    const query = new URLSearchParams({ instId: `${symbol}-${QUOTE}`, bar: OKX_BARS[interval], limit: String(limit) });
    // `after`: candles older than this time.
    if (after !== undefined) query.set('after', String(after));
    const parsed = OkxCandlesAnswer.safeParse(
      await this.http.json({ url: `${OKX_API}/api/v5/market/candles?${query.toString()}` }),
    );
    if (!parsed.success) throw invalid(this.http, 'candles');
    // 51001: no such instrument.
    if (parsed.data.code !== '0') throw new ProviderError(this.http.service, 'rejected', `error ${parsed.data.code}`);
    return (parsed.data.data ?? []).flatMap(([start, ...figures]) => candleOf(Number(start), figures) ?? []);
  }
}

const HtxKlines = z.object({
  status: z.string(),
  data: z
    .array(z.object({ id: z.number().int(), open: z.number(), high: z.number(), low: z.number(), close: z.number() }))
    .nullish(),
});
/** HTX answers the newest candles only (no start time), at most this many. */
const HTX_MAX_SIZE = 2000;
/** HTX's days start at midnight in UTC+8: UTC days are built from its 4-hour candles. */
const FOUR_HOURS_PER_DAY = 6;

/** HTX `/market/history/kline`: hours as they are, UTC days from six 4-hour candles. */
export class HtxExchangeCandles extends ExchangeCandles {
  readonly id = 'htx-exchange-candles';
  protected readonly exchange = 'htx' as const;

  protected async read(symbol: string, interval: CandleInterval, _from: Date, count: number): Promise<Candle[]> {
    if (interval === '1h') return this.#klines(symbol, '60min', count);
    const parts = await this.#klines(symbol, '4hour', count * FOUR_HOURS_PER_DAY);
    return utcDays(parts);
  }

  async #klines(symbol: string, period: string, size: number): Promise<Candle[]> {
    const query = new URLSearchParams({
      symbol: `${symbol}${QUOTE}`.toLowerCase(),
      period,
      size: String(Math.min(size, HTX_MAX_SIZE)),
    });
    const parsed = HtxKlines.safeParse(
      await this.http.json({ url: `${HTX_API}/market/history/kline?${query.toString()}` }),
    );
    if (!parsed.success) throw invalid(this.http, 'klines');
    // `invalid-parameter`: no such symbol.
    if (parsed.data.status !== 'ok') throw new ProviderError(this.http.service, 'rejected', 'no market');
    // HTX sends figures as JSON numbers: read as the shortest decimal that prints them.
    return (parsed.data.data ?? []).flatMap((k) => {
      const figures = [k.open, k.high, k.low, k.close].map((n) => decimalFromNumber(n));
      return candleOf(k.id * 1000, figures) ?? [];
    });
  }
}

/** Whole UTC days from 4-hour candles: the oldest day is dropped when its first hours are missing. */
export function utcDays(parts: readonly Candle[]): Candle[] {
  const day = STEP_MS['1d'];
  const groups = Map.groupBy(ascending(parts), (c) => Math.floor(c.start.getTime() / day) * day);
  const days = [...groups].map(([start, group]) => ({ start, group }));
  const first = days[0];
  if (first && first.group.length < FOUR_HOURS_PER_DAY) days.shift();
  return days.flatMap(({ start, group }) => {
    const [first, ...rest] = group;
    const last = rest.at(-1) ?? first;
    if (first === undefined || last === undefined) return [];
    const parts: [Candle, ...Candle[]] = [first, ...rest];
    return [
      {
        start: new Date(start),
        open: first.open,
        high: extreme(parts, 'high', 1),
        low: extreme(parts, 'low', -1),
        close: last.close,
      },
    ];
  });
}

function extreme(group: readonly [Candle, ...Candle[]], field: 'high' | 'low', sign: 1 | -1): DecimalString {
  let best = group[0][field];
  for (const candle of group) if (compareDecimals(candle[field], best) * sign > 0) best = candle[field];
  return best;
}
