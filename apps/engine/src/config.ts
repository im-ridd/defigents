import { decimal, type RiskLimits } from '@defigents/core';
import { z } from 'zod';

/** An empty variable (as `.env.example` leaves it) counts as unset. */
const unsetIfEmpty = <S extends z.ZodType>(schema: S) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema.optional());

const integer = (min: number, max: number, fallback: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(min).max(max).default(fallback),
  );

/** Environment of the engine, checked at start (fail fast, never print values). */
const envSchema = z.object({
  APP_DATABASE_URL: z.string().min(1),
  /** Where the API announces new orders (found anyway every few seconds without it), and the worker's queue for swaps (off without it). */
  VALKEY_URL: unsetIfEmpty(z.string().min(1)),
  SIGNER_URL: unsetIfEmpty(z.url()),
  /** The engine's own token at the signer (orders and cancels only), different from the API's. */
  SIGNER_ENGINE_TOKEN: unsetIfEmpty(z.string().min(32)),
  /** The same variable as the signer and the API: the three always agree on the network. */
  SIGNER_VENUE_NETWORK: unsetIfEmpty(z.enum(['mainnet', 'testnet'])),
  /** Hyperliquid's weight shared with the worker on the same address: the worker keeps 900 of 1200. */
  ENGINE_HYPERLIQUID_WEIGHT_PER_MINUTE: integer(30, 300, 300),
  /** Reads Solana for Imperial's accounts (ADR 0057); its public address without it. */
  HELIUS_API_KEY: unsetIfEmpty(z.string().min(1)),
  ENGINE_RECONCILE_SECONDS: integer(15, 600, 60),
  /** How far from the mid a manual order may pay (buy) or take (sell), in basis points. */
  ENGINE_PRICE_BAND_BPS: integer(10, 5000, 500),
  NODE_ENV: z.string().optional(),
});

export interface EngineConfig {
  readonly databaseUrl: string;
  readonly valkeyUrl: string | undefined;
  readonly signer: { readonly url: string; readonly token: string };
  readonly network: 'mainnet' | 'testnet';
  readonly hyperliquidWeightPerMinute: number;
  readonly heliusKey: string | undefined;
  readonly reconcileMs: number;
  /** Checks of the risk engine on manual orders (ADR 0042); loss limits belong to bots (Agents 4). */
  readonly manualLimits: RiskLimits;
}

export class ConfigError extends Error {}

/** The engine is not set up here (no signer token): it has nothing to do, like the signer without its variables. */
export class EngineOffError extends Error {}

/** Same caps as the signer's defaults: the engine refuses before the signer would. */
const MANUAL_ORDER_NOTIONAL = '500';
const MANUAL_MARKET_EXPOSURE = '2000';
const MANUAL_MAX_LEVERAGE = 20;
const MANUAL_ORDERS_PER_MINUTE = 20;
const MAX_DATA_AGE_MS = 15_000;
/** Not a limit: losses stop bots, not the user's own orders. */
const NO_LOSS_LIMIT = '1000000000000';

export function loadConfig(env: NodeJS.ProcessEnv): EngineConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new ConfigError(`missing or invalid: ${names.join(', ')} (see .env.example)`);
  }
  const e = parsed.data;
  if (e.SIGNER_URL === undefined || e.SIGNER_ENGINE_TOKEN === undefined) {
    throw new EngineOffError('SIGNER_URL and SIGNER_ENGINE_TOKEN are not set: the engine stays off');
  }
  const network = e.SIGNER_VENUE_NETWORK ?? 'mainnet';
  if (network === 'testnet' && e.NODE_ENV === 'production') {
    throw new ConfigError('invalid: SIGNER_VENUE_NETWORK is testnet in production (see .env.example)');
  }
  return {
    databaseUrl: e.APP_DATABASE_URL,
    valkeyUrl: e.VALKEY_URL,
    signer: { url: e.SIGNER_URL, token: e.SIGNER_ENGINE_TOKEN },
    network,
    hyperliquidWeightPerMinute: e.ENGINE_HYPERLIQUID_WEIGHT_PER_MINUTE,
    heliusKey: e.HELIUS_API_KEY,
    reconcileMs: e.ENGINE_RECONCILE_SECONDS * 1000,
    manualLimits: {
      maxOrderNotional: decimal(MANUAL_ORDER_NOTIONAL),
      maxMarketExposure: decimal(MANUAL_MARKET_EXPOSURE),
      maxLeverage: MANUAL_MAX_LEVERAGE,
      maxDailyLoss: decimal(NO_LOSS_LIMIT),
      maxTotalLoss: decimal(NO_LOSS_LIMIT),
      maxOrdersPerMinute: MANUAL_ORDERS_PER_MINUTE,
      priceBandBps: e.ENGINE_PRICE_BAND_BPS,
      maxDataAgeMs: MAX_DATA_AGE_MS,
      minLiquidationDistanceBps: 0,
    },
  };
}
