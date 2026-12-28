import { z } from 'zod';
import { baseUnits } from './agents.ts';
import { decimalString } from './portfolio.ts';

/**
 * Swaps with a deposit address (ADR 0056): for now the quotes only, for the platform's own account. No
 * address is made and no swap is opened.
 */

const asset = z.string().min(3).max(200);

export const depositSwapCoinView = z.object({
  /** CAIP-19: it says the network too. */
  asset: z.string(),
  /** CAIP-2 of its network, and its name. */
  chain: z.string(),
  network: z.string(),
  symbol: z.string(),
  decimals: z.number().int(),
  logoUrl: z.string().nullable(),
});
export type DepositSwapCoinView = z.infer<typeof depositSwapCoinView>;

export const depositSwapCoinsResponse = z.object({ coins: z.array(depositSwapCoinView) });
export type DepositSwapCoinsResponse = z.infer<typeof depositSwapCoinsResponse>;

export const depositSwapQuoteBody = z
  .object({
    sell: asset,
    buy: asset,
    /** Base units of `sell`. */
    amount: z.string().regex(/^[1-9]\d{0,77}$/),
    /** With our fee inside, to see what it would change: nobody pays it yet (ADR 0056, section 7). */
    withFee: z.boolean(),
  })
  .refine((body) => body.sell !== body.buy, { message: 'Choose two different coins', path: ['buy'] });
export type DepositSwapQuoteBody = z.infer<typeof depositSwapQuoteBody>;

export const depositSwapRoute = z.object({
  provider: z.string(),
  /** Base units of `buy`: what should arrive, and the least it delivers before refunding instead. */
  expectedBuy: baseUnits,
  minBuy: baseUnits,
  /** From the deposit to the delivery, as the service estimates it. */
  seconds: z.number().nonnegative().nullable(),
  /** All that is lost against the market, in percent of what is sent; below zero when it gives more. */
  cost: decimalString.nullable(),
  /** What would stay with us, in percent of what is sent. */
  kept: decimalString,
});
export type DepositSwapRouteView = z.infer<typeof depositSwapRoute>;

export const depositSwapMissing = z.object({
  provider: z.string(),
  reason: z.enum(['unsupported', 'too-small', 'too-large', 'no-route', 'blocked', 'rejected', 'unavailable']),
});
export type DepositSwapMissingView = z.infer<typeof depositSwapMissing>;

export const depositSwapQuoteResponse = z.object({
  /** The best for the user first. */
  routes: z.array(depositSwapRoute),
  missing: z.array(depositSwapMissing),
  /** Market dollars of one coin at the moment of the quotes. */
  sellPriceUsd: decimalString.nullable(),
  buyPriceUsd: decimalString.nullable(),
});
export type DepositSwapQuoteResponse = z.infer<typeof depositSwapQuoteResponse>;

/** Whether an address can receive a coin: checked by the API, and never sent any further. */
export const depositSwapAddressBody = z.object({ asset, address: z.string().trim().min(1).max(120) });
export type DepositSwapAddressBody = z.infer<typeof depositSwapAddressBody>;

export const depositSwapAddressResponse = z.object({ valid: z.boolean() });
export type DepositSwapAddressResponse = z.infer<typeof depositSwapAddressResponse>;
