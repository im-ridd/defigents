import type {
  DecimalString,
  ExchangeCredentials,
  ExchangeHolding,
  ExchangePermissions,
  ExchangeReader,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { ExchangePrices, hmacHex, HoldingsTotal, invalid, optional, usdtPairs } from './common.ts';

export const BYBIT_API = 'https://api.bybit.com';
const RECV_WINDOW = '10000';

/** V5 envelope: `retCode` 0 is success. */
const Envelope = z.object({ retCode: z.number().int(), result: z.unknown() });
/** Key refused: invalid key, wrong signature, IP not allowed, expired. */
const AUTH_CODES = new Set([10003, 10004, 10005, 10007, 10009, 10010, 33004]);

const ApiKey = z.object({
  readOnly: z.number().int(),
  permissions: z.record(z.string(), z.array(z.string()).nullish()),
});
const UnifiedWallet = z.object({
  list: z.array(z.object({ coin: z.array(z.object({ coin: z.string(), walletBalance: z.string() })) })),
});
const FundWallet = z.object({ balance: z.array(z.object({ coin: z.string(), walletBalance: z.string() })).nullish() });
const EarnPositions = z.object({ list: z.array(z.object({ coin: z.string(), amount: z.string() })).nullish() });

/** Permission groups that let a key trade something. */
const TRADING = ['ContractTrade', 'Spot', 'Options', 'Derivatives', 'Exchange'];

export interface BybitOptions {
  /** Must be the `bybit` gate's client. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Bybit, read-only (Fase 8a): the key's permissions (`/v5/user/query-api`) and the coins of the
 * unified trading account, of the funding account and of Earn (flexible, on-chain, fixed term).
 * Signed requests: HMAC-SHA256 of `timestamp + key + recv window + query`, lower-case hex.
 */
export class BybitReader implements ExchangeReader {
  readonly exchange = 'bybit' as const;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: BybitOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async #get(path: string, params: Record<string, string>, credentials: ExchangeCredentials): Promise<unknown> {
    const query = new URLSearchParams(params).toString();
    const timestamp = String(this.#clock.now());
    const sign = hmacHex(credentials.secret, `${timestamp}${credentials.apiKey}${RECV_WINDOW}${query}`);
    const raw = await this.#http.json({
      url: query === '' ? `${BYBIT_API}${path}` : `${BYBIT_API}${path}?${query}`,
      headers: {
        'X-BAPI-API-KEY': credentials.apiKey,
        'X-BAPI-TIMESTAMP': timestamp,
        'X-BAPI-RECV-WINDOW': RECV_WINDOW,
        'X-BAPI-SIGN': sign,
      },
    });
    const parsed = Envelope.safeParse(raw);
    if (!parsed.success) throw invalid(this.#http, 'unexpected answer');
    if (parsed.data.retCode === 0) return parsed.data.result;
    // The code only: messages may echo the request.
    const kind = AUTH_CODES.has(parsed.data.retCode) ? 'auth' : 'rejected';
    throw new ProviderError(this.#http.service, kind, `error ${String(parsed.data.retCode)}`);
  }

  async permissions(credentials: ExchangeCredentials): Promise<ExchangePermissions> {
    const parsed = ApiKey.safeParse(await this.#get('/v5/user/query-api', {}, credentials));
    if (!parsed.success) throw invalid(this.#http, 'api key');
    const { readOnly, permissions } = parsed.data;
    const withdraw = (permissions.Wallet ?? []).includes('Withdraw');
    const trade = readOnly === 0 && TRADING.some((group) => (permissions[group] ?? []).length > 0);
    return { read: true, trade, withdraw };
  }

  async holdings(credentials: ExchangeCredentials): Promise<ExchangeHolding[]> {
    const total = new HoldingsTotal();
    const unified = UnifiedWallet.safeParse(
      await this.#get('/v5/account/wallet-balance', { accountType: 'UNIFIED' }, credentials),
    );
    if (!unified.success) throw invalid(this.#http, 'wallet balance');
    for (const coin of unified.data.list.flatMap((l) => l.coin)) total.add(coin.coin, 'spot', coin.walletBalance);
    const fund = FundWallet.safeParse(
      await this.#get('/v5/asset/transfer/query-account-coins-balance', { accountType: 'FUND' }, credentials),
    );
    if (!fund.success) throw invalid(this.#http, 'funding balance');
    for (const coin of fund.data.balance ?? []) total.add(coin.coin, 'spot', coin.walletBalance);
    const earn = [
      ['/v5/earn/position', { category: 'FlexibleSaving' }],
      ['/v5/earn/position', { category: 'OnChain' }],
      ['/v5/earn/fixed-term/position', {}],
    ] as const;
    for (const [path, params] of earn) {
      const positions = await optional(async () => {
        const parsed = EarnPositions.safeParse(await this.#get(path, params, credentials));
        if (!parsed.success) throw invalid(this.#http, 'earn positions');
        return parsed.data.list ?? [];
      }, []);
      for (const p of positions) total.add(p.coin, 'earn', p.amount);
    }
    return total.list();
  }
}

const Tickers = z.object({
  retCode: z.literal(0),
  result: z.object({ list: z.array(z.object({ symbol: z.string(), lastPrice: z.string() })) }),
});

/** Prices of the coins held on Bybit from its public spot tickers (`/v5/market/tickers`). */
export class BybitPrices extends ExchangePrices {
  readonly id = 'bybit-tickers';
  protected readonly exchange = 'bybit' as const;

  protected async load(): Promise<Map<string, DecimalString>> {
    const parsed = Tickers.safeParse(await this.http.json({ url: `${BYBIT_API}/v5/market/tickers?category=spot` }));
    if (!parsed.success) throw invalid(this.http, 'tickers');
    return usdtPairs(parsed.data.result.list.map((t) => ({ pair: t.symbol, price: t.lastPrice })));
  }
}
