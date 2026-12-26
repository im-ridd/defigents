import { z } from 'zod';

const optionalKey = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim()));

/** Integer setting; an empty value (as in .env.example) means "use the default". */
const integer = (min: number, max: number, fallback: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(min).max(max).default(fallback),
  );

/** Environment of the worker, validated at startup (fail fast, never print values). */
const envSchema = z.object({
  APP_DATABASE_URL: z.string().min(1, 'obbligatoria'),
  VALKEY_URL: z.string().min(1, 'obbligatoria: il worker usa le code BullMQ'),
  ALCHEMY_API_KEY: optionalKey,
  DRPC_API_KEY: optionalKey,
  ZERION_API_KEY: optionalKey,
  COINGECKO_DEMO_API_KEY: optionalKey,
  HELIUS_API_KEY: optionalKey,
  /** Optional: TronGrid also works without a key, at 300 credits/s. */
  TRONGRID_API_KEY: optionalKey,
  /** Optional: Tronscan (free key); without it Tron's history misses TRX paid by contracts to the wallet. */
  TRONSCAN_API_KEY: optionalKey,
  /** Optional: TonAPI also works without a key, at 1 request/s. */
  TONAPI_API_KEY: optionalKey,
  /** Optional: Cronos's explorer (free key, ADR 0030); without it Cronos has no history. */
  CRONOS_EXPLORER_API_KEY: optionalKey,
  /** Optional: Etherscan (free key) reads the EVM history of the chains it serves free, before Alchemy (ADR 0017). */
  ETHERSCAN_API_KEY: optionalKey,
  /** Optional: Nansen's smart money lists in the discovery (ADR 0032), 10 credits a day. */
  NANSEN_API_KEY: optionalKey,
  /** Optional: Google's free language model reads the airdrop channel (ADR 0037); without it nothing is read. */
  GOOGLE_AI_API_KEY: optionalKey,
  /** Optional: Jupiter's portal key for the Solana swap routes (Agents 3-8); without it, the free limit. */
  JUPITER_API_KEY: optionalKey,
  /** The swap services compared for a week (ADR 0056): both keys, and `on` to start. */
  INTENTS_API_KEY: optionalKey,
  RELAY_API_KEY: optionalKey,
  SWAP_QUOTES: z.enum(['on', 'off', '']).optional(),
  /** The user's own Steem/Hive nodes, asked before the public ones. */
  STEEM_NODE_URL: optionalKey.pipe(z.url().optional()),
  HIVE_NODE_URL: optionalKey.pipe(z.url().optional()),
  SNAPSHOT_INTERVAL_MINUTES: integer(5, 24 * 60, 60),
  PRICES_INTERVAL_MINUTES: integer(1, 24 * 60, 15),
  DISCOVERY_INTERVAL_HOURS: integer(1, 30 * 24, 24),
  /** Zerion's free Developer plan (2026-12-26); a quarter of it for the DeFi positions. Its demo plan has 300. */
  ZERION_CALLS_PER_DAY: integer(0, 100_000, 2000),
  /** CoinGecko Demo allows 10k calls/month. */
  COINGECKO_CALLS_PER_MONTH: integer(0, 10_000_000, 9000),
  /** Spacing between Alchemy calls: bursts triggered throughput warnings in the spikes. */
  ALCHEMY_MIN_INTERVAL_MS: integer(0, 10_000, 250),
  /**
   * Alchemy's free tier gives 30M compute units a month, about 1M a day: at some 50 units a call
   * on average, 20k calls a day spread it over the month. 0 sets no budget (a paid plan).
   */
  ALCHEMY_CALLS_PER_DAY: integer(0, 10_000_000, 20_000),
  /** Opens the exchange credentials sealed by the API (ADR 0027); without it exchanges are off. */
  EXCHANGE_SEAL_PRIVATE_KEY: optionalKey,
  /** The platform's Telegram bot (ADR 0043); without it no alert leaves the app. */
  TELEGRAM_BOT_TOKEN: optionalKey,
  /** The app's public origin, for the link under each alert; without it the alerts carry no link. */
  WEB_ORIGIN: optionalKey.pipe(z.url().optional()),
  /** The venues' network of the managed wallets, as for the signer and the API (ADR 0042). */
  SIGNER_VENUE_NETWORK: z.enum(['mainnet', 'testnet', '']).optional(),
  NODE_ENV: z.string().optional(),
});

export interface ProviderKeys {
  alchemy: string | undefined;
  drpc: string | undefined;
  zerion: string | undefined;
  coingecko: string | undefined;
  helius: string | undefined;
  trongrid: string | undefined;
  tronscan: string | undefined;
  tonapi: string | undefined;
  cronosExplorer: string | undefined;
  etherscan: string | undefined;
  nansen: string | undefined;
  googleAi: string | undefined;
  jupiter: string | undefined;
  nearIntents: string | undefined;
  relay: string | undefined;
}

/** Own nodes of chains without API keys (Steem, Hive). */
export interface OwnNodes {
  steem: string | undefined;
  hive: string | undefined;
}

export interface WorkerConfig {
  databaseUrl: string;
  valkeyUrl: string;
  keys: ProviderKeys;
  nodes: OwnNodes;
  snapshotIntervalMs: number;
  pricesIntervalMs: number;
  discoveryIntervalMs: number;
  zerionCallsPerDay: number;
  coingeckoCallsPerMonth: number;
  alchemyMinIntervalMs: number;
  /** 0: no budget. */
  alchemyCallsPerDay: number;
  /** The private half of the exchange credentials' key pair (ADR 0027). */
  exchangeSealPrivateKey: string | undefined;
  /** The Telegram bot's token (ADR 0043). */
  telegramBotToken: string | undefined;
  /** The app's origin, without a trailing slash. */
  appUrl: string | undefined;
  /** Where the managed wallets' venue accounts live: their values are read there (Agents 3-10f). */
  venueNetwork: 'mainnet' | 'testnet';
  /** Whether the swap services are asked for quotes every hour (docs/piani/fase-swap.md). */
  swapQuotes: boolean;
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only: values may be secrets.
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new ConfigError(`configurazione del worker non valida (vedi .env.example): ${problems.join('; ')}`);
  }
  const e = parsed.data;
  const venueNetwork = e.SIGNER_VENUE_NETWORK === 'testnet' ? 'testnet' : 'mainnet';
  if (venueNetwork === 'testnet' && e.NODE_ENV === 'production') {
    throw new ConfigError(
      'invalid worker configuration (see .env.example): SIGNER_VENUE_NETWORK=testnet is for development',
    );
  }
  return {
    databaseUrl: e.APP_DATABASE_URL,
    valkeyUrl: e.VALKEY_URL,
    keys: {
      alchemy: e.ALCHEMY_API_KEY,
      drpc: e.DRPC_API_KEY,
      zerion: e.ZERION_API_KEY,
      coingecko: e.COINGECKO_DEMO_API_KEY,
      helius: e.HELIUS_API_KEY,
      trongrid: e.TRONGRID_API_KEY,
      tronscan: e.TRONSCAN_API_KEY,
      tonapi: e.TONAPI_API_KEY,
      cronosExplorer: e.CRONOS_EXPLORER_API_KEY,
      etherscan: e.ETHERSCAN_API_KEY,
      nansen: e.NANSEN_API_KEY,
      googleAi: e.GOOGLE_AI_API_KEY,
      jupiter: e.JUPITER_API_KEY,
      nearIntents: e.INTENTS_API_KEY,
      relay: e.RELAY_API_KEY,
    },
    nodes: { steem: e.STEEM_NODE_URL, hive: e.HIVE_NODE_URL },
    snapshotIntervalMs: e.SNAPSHOT_INTERVAL_MINUTES * 60_000,
    pricesIntervalMs: e.PRICES_INTERVAL_MINUTES * 60_000,
    discoveryIntervalMs: e.DISCOVERY_INTERVAL_HOURS * 3_600_000,
    zerionCallsPerDay: e.ZERION_CALLS_PER_DAY,
    coingeckoCallsPerMonth: e.COINGECKO_CALLS_PER_MONTH,
    alchemyMinIntervalMs: e.ALCHEMY_MIN_INTERVAL_MS,
    alchemyCallsPerDay: e.ALCHEMY_CALLS_PER_DAY,
    exchangeSealPrivateKey: e.EXCHANGE_SEAL_PRIVATE_KEY,
    telegramBotToken: e.TELEGRAM_BOT_TOKEN,
    appUrl: e.WEB_ORIGIN === undefined ? undefined : new URL(e.WEB_ORIGIN).origin,
    venueNetwork,
    swapQuotes: e.SWAP_QUOTES === 'on',
  };
}
