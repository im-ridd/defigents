import { z } from 'zod';
import { parseUnits } from './venues/decimal.ts';
import type { HyperliquidNetwork } from './venues/hyperliquid/signing.ts';
import { DEFAULT_CAPS } from './venues/caps.ts';
import type { PlatformCaps } from './venues/policy.ts';

const positiveDecimal = z.string().refine((text) => (parseUnits(text) ?? 0n) > 0n, 'a positive decimal');
/** An empty variable (as `.env.example` leaves it) counts as unset. */
const unsetIfEmpty = <S extends z.ZodType>(schema: S) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

/**
 * The signer's environment: its own database role, the tokens its callers present, the venue network
 * it signs for and the platform's caps (ADR 0042). Unset caps take the defaults of `caps.ts`.
 */
const configSchema = z.object({
  SIGNER_DATABASE_URL: z.url(),
  /** Shared with the API; at least 32 characters. */
  SIGNER_API_TOKEN: z.string().min(32),
  /** Shared with the engine, which reaches only orders and cancels; empty while there is no engine. */
  SIGNER_ENGINE_TOKEN: unsetIfEmpty(z.string().min(32)),
  SIGNER_HOST: z.string().min(1).default('127.0.0.1'),
  SIGNER_PORT: z.coerce.number().int().min(1).max(65_535).default(3002),
  /** `testnet` only outside production: the production signer signs for the mainnet alone. */
  SIGNER_VENUE_NETWORK: unsetIfEmpty(z.enum(['mainnet', 'testnet'])),
  /** USDC per order, and per wallet over 24 hours, for orders that open risk. */
  SIGNER_MAX_ORDER_NOTIONAL: unsetIfEmpty(positiveDecimal),
  SIGNER_MAX_DAILY_NOTIONAL: unsetIfEmpty(positiveDecimal),
  SIGNER_MAX_ORDERS_PER_MINUTE: unsetIfEmpty(z.coerce.number().int().min(1).max(600)),
  NODE_ENV: z.string().optional(),
});

export interface SignerConfig {
  databaseUrl: string;
  apiToken: string;
  engineToken: string | undefined;
  host: string;
  port: number;
  network: HyperliquidNetwork;
  caps: PlatformCaps;
}

export class ConfigError extends Error {}

/** Reads the configuration; the error names the variables, never their values. */
export function loadConfig(env: NodeJS.ProcessEnv): SignerConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new ConfigError(`missing or invalid: ${names.join(', ')} (see .env.example)`);
  }
  const e = parsed.data;
  const engineToken = e.SIGNER_ENGINE_TOKEN;
  const network = e.SIGNER_VENUE_NETWORK ?? 'mainnet';
  if (network === 'testnet' && e.NODE_ENV === 'production') {
    throw new ConfigError('invalid: SIGNER_VENUE_NETWORK is testnet in production (see .env.example)');
  }
  if (engineToken !== undefined && engineToken === e.SIGNER_API_TOKEN) {
    throw new ConfigError('invalid: SIGNER_ENGINE_TOKEN must differ from SIGNER_API_TOKEN (see .env.example)');
  }
  const units = (text: string | undefined, fallback: bigint): bigint =>
    text === undefined ? fallback : (parseUnits(text) ?? fallback);
  return {
    databaseUrl: e.SIGNER_DATABASE_URL,
    apiToken: e.SIGNER_API_TOKEN,
    engineToken,
    host: e.SIGNER_HOST,
    port: e.SIGNER_PORT,
    network,
    caps: {
      maxOrderNotional: units(e.SIGNER_MAX_ORDER_NOTIONAL, DEFAULT_CAPS.maxOrderNotional),
      maxDailyNotional: units(e.SIGNER_MAX_DAILY_NOTIONAL, DEFAULT_CAPS.maxDailyNotional),
      maxOpeningPerMinute: e.SIGNER_MAX_ORDERS_PER_MINUTE ?? DEFAULT_CAPS.maxOpeningPerMinute,
    },
  };
}
