import { createHmac } from 'node:crypto';
import {
  addDecimals,
  cexChainId,
  decimal,
  decimalFromNumber,
  parseAssetId,
  type ChainId,
  type DecimalString,
  type ExchangeCredentials,
  type ExchangeHolding,
  type ExchangePermissions,
  type ExchangePlace,
  type ExchangeReader,
  type Price,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

/** HTX's REST host (the API documentation still names it after Huobi). */
export const HTX_HOST = 'api.huobi.pro';
export const HTX_API = `https://${HTX_HOST}`;
const HTX_CHAIN: ChainId = cexChainId('htx');

/** Byte order (ASCII), as HTX sorts the parameters; `localeCompare` would not. */
function byCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Signature version 2 of HTX's private API: the request's parameters plus the key id, the method
 * and the time (UTC, seconds), sorted by name and URL-encoded; HMAC-SHA256 of
 * `GET\n<host>\n<path>\n<query>` with the secret, in base64, appended as `Signature`.
 */
export function htxSignedUrl(
  path: string,
  params: Readonly<Record<string, string>>,
  credentials: ExchangeCredentials,
  now: Date,
): string {
  const all: Record<string, string> = {
    ...params,
    AccessKeyId: credentials.apiKey,
    SignatureMethod: 'HmacSHA256',
    SignatureVersion: '2',
    Timestamp: now.toISOString().slice(0, 19),
  };
  const query = Object.keys(all)
    .toSorted(byCodeUnits)
    .map((key) => `${key}=${encodeURIComponent(all[key] ?? '')}`)
    .join('&');
  const signature = createHmac('sha256', credentials.secret)
    .update(['GET', HTX_HOST, path, query].join('\n'))
    .digest('base64');
  return `${HTX_API}${path}?${query}&Signature=${encodeURIComponent(signature)}`;
}

/** v1 answers `{ status, data }`, v2 `{ code, data }`; errors carry a code and a message. */
const V1 = z.object({ status: z.string(), 'err-code': z.string().nullish(), data: z.unknown() });
const V2 = z.object({ code: z.number().int(), message: z.string().nullish(), data: z.unknown() });

const UidSchema = z.number().int().positive();
const ApiKeysSchema = z.array(
  z.object({ accessKey: z.string(), permission: z.string(), status: z.string().nullish() }),
);
const AccountsSchema = z.array(z.object({ id: z.number().int(), type: z.string(), state: z.string() }));
const BalanceSchema = z.object({
  list: z.array(z.object({ currency: z.string(), type: z.string(), balance: z.string().regex(/^-?\d+(\.\d+)?$/) })),
});

/** Errors that mean the key itself is refused (wrong, expired, IP not allowed). */
const AUTH_ERRORS = new Set([
  'api-signature-not-valid',
  'invalid-access-key',
  'login-required',
  'api-key-invalid',
  'forbidden-trade-for-ip',
]);
const AUTH_CODES = new Set([1002, 1003, 403]);

/** Accounts whose coins earn (HTX Earn, savings): shown as positions too. */
const EARN_ACCOUNTS = new Set(['deposit-earning', 'investment']);
/** Accounts that hold no coins of the user's (loyalty points). */
const SKIPPED_ACCOUNTS = new Set(['point']);

export interface HtxOptions {
  /** Must be the `htx` gate's client. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * HTX, read-only (Fase 8a): the key's permissions (`/v2/user/api-key`) and the balances of every
 * account (`/v1/account/accounts` and their balance), spot and Earn. Futures (another API host)
 * are not read yet.
 */
export class HtxReader implements ExchangeReader {
  readonly exchange = 'htx' as const;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: HtxOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async #get(path: string, params: Record<string, string>, credentials: ExchangeCredentials): Promise<unknown> {
    const url = htxSignedUrl(path, params, credentials, new Date(this.#clock.now()));
    const raw = await this.#http.json({ url });
    const v2 = V2.safeParse(raw);
    if (v2.success) {
      if (v2.data.code === 200) return v2.data.data;
      throw this.#error(String(v2.data.code), AUTH_CODES.has(v2.data.code));
    }
    const v1 = V1.safeParse(raw);
    if (!v1.success) throw new ProviderError(this.#http.service, 'invalid-response', 'unexpected answer');
    if (v1.data.status === 'ok') return v1.data.data;
    const code = v1.data['err-code'] ?? 'unknown';
    throw this.#error(code, AUTH_ERRORS.has(code));
  }

  /** The exchange's error code only: its messages may echo the request. */
  #error(code: string, auth: boolean): ProviderError {
    return new ProviderError(this.#http.service, auth ? 'auth' : 'rejected', `error ${code}`);
  }

  async permissions(credentials: ExchangeCredentials): Promise<ExchangePermissions> {
    const uid = UidSchema.safeParse(await this.#get('/v2/user/uid', {}, credentials));
    if (!uid.success) throw new ProviderError(this.#http.service, 'invalid-response', 'uid');
    const keys = ApiKeysSchema.safeParse(
      await this.#get('/v2/user/api-key', { uid: String(uid.data), accessKey: credentials.apiKey }, credentials),
    );
    const key = keys.data?.find((k) => k.accessKey === credentials.apiKey);
    if (!key) throw new ProviderError(this.#http.service, 'invalid-response', 'api key not listed');
    const granted = new Set(key.permission.split(',').map((p) => p.trim()));
    return { read: granted.has('readOnly'), trade: granted.has('trade'), withdraw: granted.has('withdraw') };
  }

  async holdings(credentials: ExchangeCredentials): Promise<ExchangeHolding[]> {
    const accounts = AccountsSchema.safeParse(await this.#get('/v1/account/accounts', {}, credentials));
    if (!accounts.success) throw new ProviderError(this.#http.service, 'invalid-response', 'accounts');
    const totals = new Map<string, { symbol: string; place: ExchangePlace; amount: DecimalString }>();
    for (const account of accounts.data.filter((a) => !SKIPPED_ACCOUNTS.has(a.type))) {
      const balance = BalanceSchema.safeParse(
        await this.#get(`/v1/account/accounts/${String(account.id)}/balance`, {}, credentials),
      );
      if (!balance.success) throw new ProviderError(this.#http.service, 'invalid-response', 'balance');
      const place: ExchangePlace = EARN_ACCOUNTS.has(account.type) ? 'earn' : 'spot';
      for (const [symbol, amount] of netPerCurrency(balance.data.list)) {
        const key = `${place}|${symbol}`;
        totals.set(key, { symbol, place, amount: addDecimals(totals.get(key)?.amount ?? decimal('0'), amount) });
      }
    }
    return [...totals.values()].filter((h) => h.amount !== '0');
  }
}

/**
 * One account's coins per currency: available, frozen in orders and locked are all the user's;
 * loans and interest come negative and offset their currency. A currency left owing (a margin
 * debt in another coin than the collateral) is not counted: debts are not read yet.
 */
function netPerCurrency(list: readonly { currency: string; balance: string }[]): Map<string, DecimalString> {
  const net = new Map<string, DecimalString>();
  for (const line of list) {
    const symbol = line.currency.toUpperCase();
    net.set(symbol, addDecimals(net.get(symbol) ?? decimal('0'), decimal(line.balance)));
  }
  for (const [symbol, amount] of net) if (amount === '0' || amount.startsWith('-')) net.delete(symbol);
  return net;
}

const TickersSchema = z.object({
  status: z.literal('ok'),
  data: z.array(z.object({ symbol: z.string(), close: z.number().nullish() })),
});
/** Tickers change every second; one reading a minute is plenty for hourly snapshots. */
const TICKERS_TTL_MS = 60_000;
/** Dollar stablecoins quoted against USDT on HTX; USDT itself counts as one dollar. */
const QUOTE = 'USDT';

/**
 * Prices of the coins held on HTX from HTX's own public tickers (`/market/tickers`, no key): each
 * coin's last price in USDT, USDT counted as one dollar.
 */
export class HtxPrices implements PriceProvider {
  readonly id = 'htx-tickers';
  readonly #http: HttpClient;
  readonly #clock: Clock;
  #cache: { at: number; prices: Promise<Map<string, DecimalString>> } | undefined;

  constructor(options: HtxOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === HTX_CHAIN;
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const wanted = request.assets.filter((a) => parseAssetId(a).chainId === HTX_CHAIN);
    if (wanted.length === 0) return { prices: [], assets: [] };
    const tickers = await this.#tickers();
    const provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const prices: Price[] = wanted.flatMap((assetId) => {
      const symbol = parseAssetId(assetId).assetReference;
      const usd = symbol === QUOTE ? decimal('1') : tickers.get(`${symbol}${QUOTE}`);
      return usd === undefined ? [] : [{ assetId, usd, provenance }];
    });
    return { prices, assets: [] };
  }

  #tickers(): Promise<Map<string, DecimalString>> {
    const now = this.#clock.now();
    if (this.#cache && now - this.#cache.at < TICKERS_TTL_MS) return this.#cache.prices;
    const prices = this.#read();
    this.#cache = { at: now, prices };
    prices.catch(() => {
      this.#cache = undefined;
    });
    return prices;
  }

  async #read(): Promise<Map<string, DecimalString>> {
    const parsed = TickersSchema.safeParse(await this.#http.json({ url: `${HTX_API}/market/tickers` }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'tickers');
    return new Map(
      parsed.data.data.flatMap((t) =>
        t.close === null || t.close === undefined || t.close <= 0
          ? []
          : [[t.symbol.toUpperCase(), decimalFromNumber(t.close)] as const],
      ),
    );
  }
}
