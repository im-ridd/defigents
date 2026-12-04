import type {
  DecimalString,
  ExchangeCredentials,
  ExchangeHolding,
  ExchangePermissions,
  ExchangeReader,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { ExchangePrices, hmacBase64, HoldingsTotal, invalid, optional, usdtPairs } from './common.ts';

export const OKX_API = 'https://www.okx.com';

/** v5 envelope: `code` "0" is success. */
const Envelope = z.object({ code: z.string(), data: z.unknown() });

const Config = z.array(z.object({ perm: z.string() }));
const TradingBalance = z.array(z.object({ details: z.array(z.object({ ccy: z.string(), eq: z.string() })) }));
const FundingBalance = z.array(z.object({ ccy: z.string(), bal: z.string() }));
const Savings = z.array(z.object({ ccy: z.string(), amt: z.string() }));
const OnChainEarn = z.array(
  z.object({ investData: z.array(z.object({ ccy: z.string(), amt: z.string() })).nullish() }),
);

export interface OkxOptions {
  /** Must be the `okx` gate's client. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * OKX, read-only (Fase 8a): the key's permissions (`/api/v5/account/config`) and the coins of the
 * trading account, of the funding account and of Earn (simple earn savings, on-chain earn).
 * Signed requests: Base64 HMAC-SHA256 of `timestamp + method + path with query`, with the key's
 * passphrase.
 */
export class OkxReader implements ExchangeReader {
  readonly exchange = 'okx' as const;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: OkxOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  async #get(path: string, credentials: ExchangeCredentials): Promise<unknown> {
    if (!credentials.passphrase) throw new ProviderError(this.#http.service, 'auth', 'passphrase missing');
    const timestamp = new Date(this.#clock.now()).toISOString();
    const raw = await this.#http.json({
      url: `${OKX_API}${path}`,
      headers: {
        'OK-ACCESS-KEY': credentials.apiKey,
        'OK-ACCESS-SIGN': hmacBase64(credentials.secret, `${timestamp}GET${path}`),
        'OK-ACCESS-TIMESTAMP': timestamp,
        'OK-ACCESS-PASSPHRASE': credentials.passphrase,
      },
    });
    const parsed = Envelope.safeParse(raw);
    if (!parsed.success) throw invalid(this.#http, 'unexpected answer');
    if (parsed.data.code === '0') return parsed.data.data;
    // 501xx are the API key's errors (key, signature, passphrase, IP); the code only, never the message.
    const kind = parsed.data.code.startsWith('501') ? 'auth' : 'rejected';
    throw new ProviderError(this.#http.service, kind, `error ${parsed.data.code}`);
  }

  async permissions(credentials: ExchangeCredentials): Promise<ExchangePermissions> {
    const parsed = Config.safeParse(await this.#get('/api/v5/account/config', credentials));
    const perm = parsed.data?.[0]?.perm;
    if (perm === undefined) throw invalid(this.#http, 'account config');
    const granted = new Set(perm.split(',').map((p) => p.trim()));
    return { read: granted.has('read_only'), trade: granted.has('trade'), withdraw: granted.has('withdraw') };
  }

  async holdings(credentials: ExchangeCredentials): Promise<ExchangeHolding[]> {
    const total = new HoldingsTotal();
    const trading = TradingBalance.safeParse(await this.#get('/api/v5/account/balance', credentials));
    if (!trading.success) throw invalid(this.#http, 'trading balance');
    for (const d of trading.data.flatMap((a) => a.details)) total.add(d.ccy, 'spot', d.eq);
    const funding = FundingBalance.safeParse(await this.#get('/api/v5/asset/balances', credentials));
    if (!funding.success) throw invalid(this.#http, 'funding balance');
    for (const f of funding.data) total.add(f.ccy, 'spot', f.bal);
    const savings = await optional(async () => {
      const parsed = Savings.safeParse(await this.#get('/api/v5/finance/savings/balance', credentials));
      if (!parsed.success) throw invalid(this.#http, 'savings');
      return parsed.data;
    }, []);
    for (const s of savings) total.add(s.ccy, 'earn', s.amt);
    const onChain = await optional(async () => {
      const parsed = OnChainEarn.safeParse(await this.#get('/api/v5/finance/staking-defi/orders-active', credentials));
      if (!parsed.success) throw invalid(this.#http, 'on-chain earn');
      return parsed.data.flatMap((o) => o.investData ?? []);
    }, []);
    for (const i of onChain) total.add(i.ccy, 'earn', i.amt);
    return total.list();
  }
}

const Tickers = z.object({
  code: z.literal('0'),
  data: z.array(z.object({ instId: z.string(), last: z.string() })),
});

/** Prices of the coins held on OKX from its public spot tickers (`/api/v5/market/tickers`). */
export class OkxPrices extends ExchangePrices {
  readonly id = 'okx-tickers';
  protected readonly exchange = 'okx' as const;

  protected async load(): Promise<Map<string, DecimalString>> {
    const parsed = Tickers.safeParse(await this.http.json({ url: `${OKX_API}/api/v5/market/tickers?instType=SPOT` }));
    if (!parsed.success) throw invalid(this.http, 'tickers');
    return usdtPairs(parsed.data.data.map((t) => ({ pair: t.instId, price: t.last })));
  }
}
