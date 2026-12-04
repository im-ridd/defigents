import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { tenantParams } from './portfolio.ts';

/**
 * Exchange accounts (Fase 8a, ADR 0027): API keys read-only on centralised exchanges. Credentials
 * go in once, sealed for the worker; they never come back.
 */
export const exchangeId = z.enum(['htx', 'binance', 'bybit', 'okx']);
export type ExchangeId = z.infer<typeof exchangeId>;

/** Printable characters without spaces, as exchanges issue them. */
const credential = z
  .string()
  .trim()
  .min(8)
  .max(256)
  .regex(/^[\x21-\x7e]+$/);

export const addExchangeAccountBody = z.object({
  exchange: exchangeId,
  label: z.string().trim().min(1).max(60),
  apiKey: credential,
  secret: credential,
  /** OKX only: the passphrase chosen when the key was created. */
  passphrase: z.string().min(1).max(128).optional(),
});
export type AddExchangeAccountBody = z.infer<typeof addExchangeAccountBody>;

export const exchangePermissions = z.object({ read: z.boolean(), trade: z.boolean(), withdraw: z.boolean() });

export const exchangeAccountView = z.object({
  id: uuid,
  exchange: exchangeId,
  label: z.string(),
  /** Last characters of the API key. */
  keyHint: z.string(),
  /** `pending` until checked; `refused` keys (they could withdraw) are not used. */
  status: z.enum(['pending', 'ok', 'refused', 'error']),
  statusDetail: z.string().nullable(),
  permissions: exchangePermissions.nullable(),
  checkedAt: isoDate.nullable(),
  createdAt: isoDate,
  /** The wallet its balances are stored under, once the key is accepted. */
  walletId: uuid.nullable(),
});
export type ExchangeAccountView = z.infer<typeof exchangeAccountView>;

export const exchangeAccountsResponse = z.object({
  accounts: z.array(exchangeAccountView),
  /** False when the server has no key to seal credentials with: accounts cannot be added. */
  enabled: z.boolean(),
});
export type ExchangeAccountsResponse = z.infer<typeof exchangeAccountsResponse>;

export const exchangeAccountParams = tenantParams.extend({ accountId: uuid });
