import { VenueRefusedError, type ArchTransaction } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { onTheWire } from './chain.ts';
import { Markets, type RawMarket } from './markets.ts';
import { ARCH_API_URL } from './network.ts';
import {
  Fills,
  FundingPayments,
  PastOrders,
  RestingOrder,
  type RawFill,
  type RawFunding,
  type RawPastOrder,
} from './orders.ts';
import { checked } from './read.ts';
import { whole } from './units.ts';

/** Arch explains a refusal in the body: the HTTP client must hand it over. */
export const ARCH_ANSWERED_STATUSES = [400, 403, 404, 409, 422] as const;

/** Some whole numbers come as text. */
const digits = z.string().regex(/^\d+$/).transform(BigInt);
/** What the exchange did not take, and why. */
export const Refusal = z.object({ error: z.string(), message: z.string().optional() });
const UNKNOWN_ACCOUNT = 'unknown_account';

const Position = z.object({
  market: z.number().int().nonnegative(),
  symbol: z.string(),
  /** In lots; negative for a short. */
  size: whole,
  entry_price: whole,
  mark_price: whole,
  unrealized_pnl: whole,
  liquidation_price: whole.nullable(),
  isolated: z.boolean(),
  /** Set aside for an isolated position. */
  margin: whole,
});
const Account = z.object({
  settled: whole,
  pending: whole,
  equity: whole,
  initial_margin: whole,
  free_collateral: whole,
  withdraw_seq: whole,
  positions: z.array(Position),
  orders: z.array(RestingOrder),
});
export type ExchangeAccount = z.infer<typeof Account>;

const Candles = z.array(z.object({ t: z.number().int().positive(), o: whole, h: whole, l: whole, c: whole }));
export type RawCandle = z.infer<typeof Candles>[number];

const Stats = z.object({ net_notional: whole, maker_equity: whole });
const Info = z.object({ operator: z.string().regex(/^[0-9a-f]{64}$/) });
const Withdrawn = z.object({ txid: z.string().regex(/^[0-9a-f]{64}$/) });

const MAX_REASON = 160;
export const reasonOf = ({ error, message = error }: z.infer<typeof Refusal>): string => message.slice(0, MAX_REASON);

const Keys = z.object({
  keys: z.array(
    z.object({ public_key: z.string().regex(/^[0-9a-f]{64}$/), valid_until_ms: digits, expired: z.boolean() }),
  ),
  nonce: digits,
});
export type ArchKeys = z.infer<typeof Keys>;

/** Arch's exchange, by its public API; no key. */
export class ArchExchange {
  readonly #http: HttpClient;

  /** Made with `answeredStatuses: ARCH_ANSWERED_STATUSES` and `preciseIntegers`. */
  constructor(http: HttpClient) {
    this.#http = http;
  }

  /** Null for a wallet that never deposited. */
  async account(address: string): Promise<ExchangeAccount | null> {
    const body = await this.#http.json({ url: `${ARCH_API_URL}/account?account=${address}` });
    const refused = Refusal.safeParse(body);
    if (refused.success && refused.data.error === UNKNOWN_ACCOUNT) return null;
    return checked(this.#http, Account, body, 'account');
  }

  /** The market maker's own money, and the positions it holds the other side of. */
  async maker(): Promise<{ readonly capital: bigint; readonly exposure: bigint }> {
    const stats = checked(this.#http, Stats, await this.#get('/stats'), 'statistics');
    return { capital: stats.maker_equity, exposure: stats.net_notional };
  }

  /** Its latest 200 orders, the newest first, open ones included: the exchange forgets the finished in hours. */
  async pastOrders(address: string): Promise<readonly RawPastOrder[]> {
    return checked(this.#http, PastOrders, await this.#of('/orders/history', address), 'orders');
  }

  /** Its latest 200 trades, the newest first. */
  async fills(address: string): Promise<readonly RawFill[]> {
    return checked(this.#http, Fills, await this.#of('/fills', address), 'trades');
  }

  /** Its latest 720 payments, the newest first. */
  async funding(address: string): Promise<readonly RawFunding[]> {
    return checked(this.#http, FundingPayments, await this.#of('/funding/payments', address), 'funding');
  }

  /** The last candles of a market that start before `before`, in milliseconds. */
  async candles(market: number, interval: string, before: number): Promise<readonly RawCandle[]> {
    const query = `market=${String(market)}&interval=${interval}&limit=1000&before=${String(before)}`;
    return checked(this.#http, Candles, await this.#get(`/candles?${query}`), 'candles');
  }

  /** The key that signs a withdrawal next to the wallet's. */
  async operator(): Promise<string> {
    return checked(this.#http, Info, await this.#get('/info'), 'exchange').operator;
  }

  async markets(): Promise<readonly RawMarket[]> {
    return checked(this.#http, Markets, await this.#get('/markets'), 'markets');
  }

  /** The keys that may trade for the account, and the number of its last change of them. */
  async keys(address: string): Promise<ArchKeys> {
    const body = await this.#get(`/api-keys?account=${address}`);
    const refused = Refusal.safeParse(body);
    if (refused.success && refused.data.error === UNKNOWN_ACCOUNT) return { keys: [], nonce: 0n };
    return checked(this.#http, Keys, body, 'trading keys');
  }

  /** The wallet's own approval or revocation of a trading key, as signed. */
  async changeKey(change: 'approve' | 'revoke', body: Readonly<Record<string, unknown>>): Promise<void> {
    const answer = await this.#http.json({ url: `${ARCH_API_URL}/api-keys/${change}`, method: 'POST', body });
    const refused = Refusal.safeParse(answer);
    if (refused.success) throw new VenueRefusedError('rejected', reasonOf(refused.data));
    checked(this.#http, Keys, answer, 'answer to a change of the trading keys');
  }

  /** The exchange signs the withdrawal too and sends it: its id on the chain. */
  async withdraw(transaction: ArchTransaction): Promise<string> {
    const body = await this.#http.json({
      url: `${ARCH_API_URL}/withdraw`,
      method: 'POST',
      body: { transaction: onTheWire(transaction) },
    });
    const refused = Refusal.safeParse(body);
    if (refused.success) throw new VenueRefusedError('rejected', reasonOf(refused.data));
    return checked(this.#http, Withdrawn, body, 'withdrawal').txid;
  }

  /** A list of an account; empty for a wallet that never deposited. */
  async #of(path: string, address: string): Promise<unknown> {
    const body = await this.#get(`${path}?account=${address}`);
    const refused = Refusal.safeParse(body);
    return refused.success && refused.data.error === UNKNOWN_ACCOUNT ? [] : body;
  }

  #get(path: string): Promise<unknown> {
    return this.#http.json({ url: `${ARCH_API_URL}${path}` });
  }
}
