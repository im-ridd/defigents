import { VenueRefusedError, type ArchTransaction } from '@defigents/core';
import type { HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { onTheWire } from './chain.ts';
import { ARCH_API_URL } from './network.ts';
import { checked } from './read.ts';

/** Arch explains a refusal in the body: the HTTP client must hand it over. */
export const ARCH_ANSWERED_STATUSES = [400, 403, 404, 409, 422] as const;

/** Money is in millionths of a dollar; a price is of one lot. */
const atoms = z.union([z.number().int(), z.bigint()]).transform(BigInt);
const Refusal = z.object({ error: z.string(), message: z.string().optional() });
const UNKNOWN_ACCOUNT = 'unknown_account';

const Position = z.object({
  market: z.number().int().nonnegative(),
  symbol: z.string(),
  /** In lots; negative for a short. */
  size: atoms,
  entry_price: atoms,
  mark_price: atoms,
  unrealized_pnl: atoms,
  liquidation_price: atoms.nullable(),
});
const Account = z.object({
  settled: atoms,
  pending: atoms,
  equity: atoms,
  initial_margin: atoms,
  free_collateral: atoms,
  withdraw_seq: atoms,
  positions: z.array(Position),
});
export type ExchangeAccount = z.infer<typeof Account>;

const Stats = z.object({ net_notional: atoms, maker_equity: atoms });
const Info = z.object({ operator: z.string().regex(/^[0-9a-f]{64}$/) });
const Markets = z.array(z.object({ market: z.number().int().nonnegative(), lots_per_unit: atoms }));
const Withdrawn = z.object({ txid: z.string().regex(/^[0-9a-f]{64}$/) });

const MAX_REASON = 160;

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

  /** The key that signs a withdrawal next to the wallet's. */
  async operator(): Promise<string> {
    return checked(this.#http, Info, await this.#get('/info'), 'exchange').operator;
  }

  /** How many lots make a coin, market by market. */
  async lots(): Promise<ReadonlyMap<number, bigint>> {
    const markets = checked(this.#http, Markets, await this.#get('/markets'), 'markets');
    return new Map(markets.map((m) => [m.market, m.lots_per_unit]));
  }

  /** The exchange signs the withdrawal too and sends it: its id on the chain. */
  async withdraw(transaction: ArchTransaction): Promise<string> {
    const body = await this.#http.json({
      url: `${ARCH_API_URL}/withdraw`,
      method: 'POST',
      body: { transaction: onTheWire(transaction) },
    });
    const refused = Refusal.safeParse(body);
    if (refused.success) {
      const { error, message = error } = refused.data;
      throw new VenueRefusedError('rejected', message.slice(0, MAX_REASON));
    }
    return checked(this.#http, Withdrawn, body, 'withdrawal').txid;
  }

  #get(path: string): Promise<unknown> {
    return this.#http.json({ url: `${ARCH_API_URL}${path}` });
  }
}
