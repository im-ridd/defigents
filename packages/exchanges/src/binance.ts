import type {
  DecimalString,
  ExchangeCredentials,
  ExchangeHolding,
  ExchangePermissions,
  ExchangeReader,
} from '@defigents/core';
import { systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { ExchangePrices, hmacHex, HoldingsTotal, invalid, optional, usdtPairs } from './common.ts';

export const BINANCE_API = 'https://api.binance.com';
/** Tolerance on our clock against Binance's (ms, the documented maximum is 60 000). */
const RECV_WINDOW = '10000';
/** Simple Earn positions per page (the API's maximum) and pages read at most. */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
/** Simple Earn flexible holdings also show in the spot wallet as `LD<coin>`. */
const FLEXIBLE_PREFIX = 'LD';

const Restrictions = z.object({
  enableReading: z.boolean(),
  enableWithdrawals: z.boolean(),
  enableSpotAndMarginTrading: z.boolean().nullish(),
  enableMargin: z.boolean().nullish(),
  enableFutures: z.boolean().nullish(),
  enableVanillaOptions: z.boolean().nullish(),
  enablePortfolioMarginTrading: z.boolean().nullish(),
});
const Account = z.object({ balances: z.array(z.object({ asset: z.string(), free: z.string(), locked: z.string() })) });
const Funding = z.array(
  z.object({
    asset: z.string(),
    free: z.string(),
    locked: z.string().nullish(),
    freeze: z.string().nullish(),
    withdrawing: z.string().nullish(),
  }),
);
const FlexiblePage = z.object({ rows: z.array(z.object({ asset: z.string(), totalAmount: z.string() })).nullish() });
const LockedPage = z.object({ rows: z.array(z.object({ asset: z.string(), amount: z.string() })).nullish() });

export interface BinanceOptions {
  /** Must be the `binance` gate's client. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Binance, read-only (Fase 8a): the key's restrictions (`/sapi/v1/account/apiRestrictions`) and
 * the coins of the spot and funding wallets and of Simple Earn (flexible and locked). Signed
 * requests: HMAC-SHA256 of the query string, in hex, with the key in `X-MBX-APIKEY`.
 */
export class BinanceReader implements ExchangeReader {
  readonly exchange = 'binance' as const;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: BinanceOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async #signed(
    method: 'GET' | 'POST',
    path: string,
    params: Record<string, string>,
    credentials: ExchangeCredentials,
  ): Promise<unknown> {
    const query = new URLSearchParams({
      ...params,
      recvWindow: RECV_WINDOW,
      timestamp: String(this.#clock.now()),
    }).toString();
    const signature = hmacHex(credentials.secret, query);
    // Errors come with HTTP 4xx (401 for a refused key): the client classifies them.
    return this.#http.json({
      url: `${BINANCE_API}${path}?${query}&signature=${signature}`,
      method,
      headers: { 'X-MBX-APIKEY': credentials.apiKey },
    });
  }

  async permissions(credentials: ExchangeCredentials): Promise<ExchangePermissions> {
    const parsed = Restrictions.safeParse(
      await this.#signed('GET', '/sapi/v1/account/apiRestrictions', {}, credentials),
    );
    if (!parsed.success) throw invalid(this.#http, 'api restrictions');
    const r = parsed.data;
    const trade = [
      r.enableSpotAndMarginTrading,
      r.enableMargin,
      r.enableFutures,
      r.enableVanillaOptions,
      r.enablePortfolioMarginTrading,
    ].some((flag) => flag === true);
    return { read: r.enableReading, trade, withdraw: r.enableWithdrawals };
  }

  async holdings(credentials: ExchangeCredentials): Promise<ExchangeHolding[]> {
    const total = new HoldingsTotal();
    const flexible = await optional(() => this.#flexible(credentials), []);
    for (const row of flexible) total.add(row.asset, 'earn', row.totalAmount);
    for (const row of await optional(() => this.#locked(credentials), [])) total.add(row.asset, 'earn', row.amount);
    const account = Account.safeParse(
      await this.#signed('GET', '/api/v3/account', { omitZeroBalances: 'true' }, credentials),
    );
    if (!account.success) throw invalid(this.#http, 'account');
    const earning = new Set(flexible.map((f) => f.asset.toUpperCase()));
    for (const b of account.data.balances) {
      // Already counted as Simple Earn.
      if (b.asset.startsWith(FLEXIBLE_PREFIX) && earning.has(b.asset.slice(FLEXIBLE_PREFIX.length))) continue;
      total.add(b.asset, 'spot', b.free);
      total.add(b.asset, 'spot', b.locked);
    }
    const funding = Funding.safeParse(await this.#signed('POST', '/sapi/v1/asset/get-funding-asset', {}, credentials));
    if (!funding.success) throw invalid(this.#http, 'funding');
    for (const f of funding.data) {
      for (const part of [f.free, f.locked, f.freeze, f.withdrawing]) total.add(f.asset, 'spot', part);
    }
    return total.list();
  }

  async #flexible(credentials: ExchangeCredentials): Promise<{ asset: string; totalAmount: string }[]> {
    return this.#pages('/sapi/v1/simple-earn/flexible/position', credentials, (raw) => {
      const parsed = FlexiblePage.safeParse(raw);
      if (!parsed.success) throw invalid(this.#http, 'flexible earn');
      return parsed.data.rows ?? [];
    });
  }

  async #locked(credentials: ExchangeCredentials): Promise<{ asset: string; amount: string }[]> {
    return this.#pages('/sapi/v1/simple-earn/locked/position', credentials, (raw) => {
      const parsed = LockedPage.safeParse(raw);
      if (!parsed.success) throw invalid(this.#http, 'locked earn');
      return parsed.data.rows ?? [];
    });
  }

  async #pages<T>(path: string, credentials: ExchangeCredentials, rows: (raw: unknown) => T[]): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const params = { current: String(page), size: String(PAGE_SIZE) };
      const batch = rows(await this.#signed('GET', path, params, credentials));
      out.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return out;
  }
}

const Tickers = z.array(z.object({ symbol: z.string(), price: z.string() }));

/** Prices of the coins held on Binance from its public tickers (`/api/v3/ticker/price`, strings). */
export class BinancePrices extends ExchangePrices {
  readonly id = 'binance-tickers';
  protected readonly exchange = 'binance' as const;

  protected async load(): Promise<Map<string, DecimalString>> {
    const parsed = Tickers.safeParse(await this.http.json({ url: `${BINANCE_API}/api/v3/ticker/price` }));
    if (!parsed.success) throw invalid(this.http, 'tickers');
    return usdtPairs(parsed.data.map((t) => ({ pair: t.symbol, price: t.price })));
  }
}
