import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString, tenantParams } from './portfolio.ts';

/**
 * Holdings entered by hand (Fase 1b, ADR 0022): coins no network we read can show (Monero), as
 * dated entries of the workspace's "Manual entries" wallet.
 */
export const manualCoin = z.object({
  assetId: z.string(),
  symbol: z.string(),
  name: z.string(),
  chainName: z.string(),
});
export type ManualCoinView = z.infer<typeof manualCoin>;

export const manualEntry = z.object({
  id: uuid,
  assetId: z.string(),
  symbol: z.string(),
  name: z.string(),
  /** Exact decimal amount of the coin. */
  amount: decimalString,
  /** When the coins were acquired: the value over time counts them from then on. */
  acquiredAt: isoDate,
  /** At today's price; null while the coin has no price. */
  valueUsd: decimalString.nullable(),
});
export type ManualEntry = z.infer<typeof manualEntry>;

export const manualEntriesResponse = z.object({
  /** The coins that can be entered. */
  coins: z.array(manualCoin),
  /** Newest acquisition first. */
  entries: z.array(manualEntry),
  /** The workspace's manual wallet, once it has one. */
  walletId: uuid.nullable(),
});
export type ManualEntriesResponse = z.infer<typeof manualEntriesResponse>;

export const addManualEntryBody = z.object({
  assetId: z.string().min(3).max(200),
  /** A positive exact decimal. */
  amount: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(40),
  /** A day, not in the future (UTC). */
  acquiredAt: z.iso.date(),
});
export type AddManualEntryBody = z.input<typeof addManualEntryBody>;

export const manualEntryParams = tenantParams.extend({ entryId: uuid });
