import {
  decimal,
  multiplyDecimals,
  type VenueAccount,
  type VenueFill,
  type VenueFillPage,
  type VenueActivityProvider,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const PACIFICA_API = 'https://api.pacifica.fi/api/v1';

/** The most fills Pacifica sends in one page. */
export const PACIFICA_PAGE = 100;
/** A Pacifica account is a Solana address. */
const ACCOUNT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

const amount = z.string().regex(DECIMAL).transform(decimal);

const FillSchema = z.object({
  history_id: z.number().int().nonnegative(),
  amount,
  price: amount,
  fee: amount,
  pnl: amount,
  created_at: z.number().int().positive(),
});

const FillsSchema = z.object({
  success: z.literal(true),
  data: z.array(FillSchema),
  has_more: z.boolean(),
});

const PortfolioSchema = z.object({
  success: z.literal(true),
  data: z.array(z.object({ account_equity: amount, pnl: amount, timestamp: z.number().int().positive() })),
});

/**
 * Pacifica (perp DEX on Solana) from its public REST API, no key (Fase 2 A5): an account's fills
 * and its equity and PnL. About ten of the 100 credits a minute each IP has go into a call, so its
 * gate keeps one call every few seconds. Points have no public API: they are typed by hand.
 */
export class PacificaVenue implements VenueActivityProvider {
  readonly id = 'pacifica';
  readonly venue = 'pacifica';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async fills(account: string, through?: Date): Promise<VenueFillPage> {
    if (!ACCOUNT.test(account)) return { fills: [], more: false };
    // `end_time` leaves out the fills at that very millisecond: one more keeps them.
    const end = through === undefined ? '' : `&end_time=${String(through.getTime() + 1)}`;
    const url = `${PACIFICA_API}/trades/history?account=${account}&limit=${String(PACIFICA_PAGE)}${end}`;
    const parsed = FillsSchema.safeParse(await this.#http.json({ url }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'trades');
    const fills = parsed.data.data.map((f): VenueFill => ({
      id: String(f.history_id),
      at: new Date(f.created_at),
      notionalUsd: multiplyDecimals(f.amount, f.price),
      feeUsd: f.fee,
      pnlUsd: f.pnl,
    }));
    return { fills: fills.toSorted((a, b) => b.at.getTime() - a.at.getTime()), more: parsed.data.has_more };
  }

  /** The newest point of the day's equity curve; an address without an account has none. */
  async account(account: string): Promise<VenueAccount | null> {
    if (!ACCOUNT.test(account)) return null;
    const url = `${PACIFICA_API}/portfolio?account=${account}&time_range=1d`;
    const parsed = PortfolioSchema.safeParse(await this.#http.json({ url }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'portfolio');
    const last = parsed.data.data.toSorted((a, b) => a.timestamp - b.timestamp).at(-1);
    return last === undefined ? null : { equityUsd: last.account_equity, pnlUsd: last.pnl };
  }
}
