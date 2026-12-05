import {
  decimalFromNumber,
  InvalidIdentifierError,
  traderAddress,
  type DecimalString,
  type SmartTrader,
  type SmartTraderListProvider,
  type SmartTraderScope,
  type TraderAddress,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const NANSEN_API = 'https://api.nansen.ai/api/v1';

/** The label of Nansen's Hyperliquid smart money traders. */
export const SMART_HL_LABEL = 'Smart HL Perps Trader';
/** EVM chains of the smart money PnL leaderboard (the ones tested in the SM-0 spike). */
export const NANSEN_EVM_CHAINS = ['ethereum', 'base', 'arbitrum'] as const;
/** Each list costs 5 credits: the two together use the 10 a day of the free plan. */
export const NANSEN_CREDITS_PER_READ = 10;

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;
const HL_ROWS = 200;
const EVM_ROWS = 50;
/** EVM traders with fewer trades in the window are left out (one lucky trade is not a record). */
const EVM_MIN_TRADES = 10;

/** Nansen sends USD amounts as JSON numbers: converted once, exactly as received. */
const Usd = z
  .number()
  .refine(Number.isFinite)
  .transform((v): DecimalString => decimalFromNumber(v));

const HlRowSchema = z.object({
  trader_address: z.string(),
  trader_address_label: z.string().nullish(),
  total_pnl: Usd,
  roi: Usd.nullish(),
  total_trades: z.number().int().nullish(),
});
const EvmRowSchema = z.object({
  address: z.string(),
  address_label: z.string().nullish(),
  total_pnl_usd: Usd,
  n_trades: z.number().int().nullish(),
});
/** Rows are checked one by one: one odd row never drops the list. */
const PageSchema = z.object({ data: z.array(z.unknown()) });

export interface NansenOptions {
  readonly id: string;
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function addressOf(raw: string): TraderAddress | undefined {
  try {
    return traderAddress(raw);
  } catch (error) {
    if (error instanceof InvalidIdentifierError) return undefined;
    throw error;
  }
}

/**
 * Nansen's smart money lists (ADR 0032): the "Smart HL Perps Trader" leaderboard of the last 30
 * days and the EVM smart money PnL leaderboard, 5 credits each. Read once a day at most.
 */
export class NansenSmartTraders implements SmartTraderListProvider {
  readonly id: string;
  readonly #options: NansenOptions;
  readonly #clock: Clock;

  constructor(options: NansenOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  async smartTraders(): Promise<readonly SmartTrader[]> {
    const perps = await this.#hyperliquid();
    const evm = await this.#evm();
    return [...perps, ...evm];
  }

  async #page(path: string, body: unknown): Promise<unknown[]> {
    const raw = await this.#options.http.json({
      url: `${NANSEN_API}/${path}`,
      method: 'POST',
      headers: { apikey: this.#options.apiKey },
      body,
    });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', path);
    return parsed.data.data;
  }

  async #hyperliquid(): Promise<SmartTrader[]> {
    const now = this.#clock.now();
    const rows = await this.#page('perp-leaderboard', {
      date: { from: isoDay(now - WINDOW_DAYS * DAY_MS), to: isoDay(now) },
      filters: { include_smart_money_labels: [SMART_HL_LABEL] },
      pagination: { page: 1, per_page: HL_ROWS },
      order_by: [{ field: 'total_pnl', direction: 'DESC' }],
    });
    return rows.flatMap((row) => {
      const checked = HlRowSchema.safeParse(row);
      const address = checked.success ? addressOf(checked.data.trader_address) : undefined;
      if (!checked.success || !address) return [];
      return [
        trader(address, 'hyperliquid', {
          label: checked.data.trader_address_label,
          pnl: checked.data.total_pnl,
          roi: checked.data.roi,
          trades: checked.data.total_trades,
        }),
      ];
    });
  }

  async #evm(): Promise<SmartTrader[]> {
    const rows = await this.#page('smart-money/pnl-leaderboard', {
      chains: NANSEN_EVM_CHAINS,
      timeframe: WINDOW_DAYS,
      filters: { n_trades: { min: EVM_MIN_TRADES } },
      pagination: { page: 1, per_page: EVM_ROWS },
      order_by: [{ field: 'total_pnl_usd', direction: 'DESC' }],
    });
    return rows.flatMap((row) => {
      const checked = EvmRowSchema.safeParse(row);
      const address = checked.success ? addressOf(checked.data.address) : undefined;
      if (!checked.success || !address) return [];
      return [
        trader(address, 'evm', {
          label: checked.data.address_label,
          pnl: checked.data.total_pnl_usd,
          // Nansen gives only the average return per trade here, not the account's.
          roi: undefined,
          trades: checked.data.n_trades,
        }),
      ];
    });
  }
}

function trader(
  address: TraderAddress,
  scope: SmartTraderScope,
  fields: {
    label: string | null | undefined;
    pnl: DecimalString;
    roi: DecimalString | null | undefined;
    trades: number | null | undefined;
  },
): SmartTrader {
  return {
    address,
    scope,
    label: fields.label === '' ? undefined : (fields.label ?? undefined),
    pnl: fields.pnl,
    roi: fields.roi ?? undefined,
    trades: fields.trades ?? undefined,
  };
}
