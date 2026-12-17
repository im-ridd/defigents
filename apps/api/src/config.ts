import { z } from 'zod';

/** Environment of the API process, validated at startup (fail fast, never print values). */
const envSchema = z.object({
  APP_DATABASE_URL: z.string().min(1, 'required'),
  VALKEY_URL: z.string().optional(),
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3001),
  RP_NAME: z.string().min(1).default('DeFiGents'),
  SESSION_IDLE_MINUTES: z.coerce
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .default(30),
  SESSION_MAX_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(7 * 24)
    .default(12),
  REAUTH_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  /** Sign-in attempts per minute and IP, for each authentication endpoint. */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(10),
  /** Which proxies may set X-Forwarded-For (nginx through the Docker bridge in production, the Next.js dev server locally). */
  TRUST_PROXY: z.string().default('loopback'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  /** The worker's public key for exchange credentials (ADR 0027); without it exchanges are off. */
  EXCHANGE_SEAL_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .optional(),
  /** The signer of managed wallets (ADR 0039); both or neither. Without them Agents shows it as unavailable. */
  SIGNER_URL: z.union([z.url(), z.literal('')]).optional(),
  SIGNER_API_TOKEN: z.union([z.string().min(32), z.literal('')]).optional(),
  /** The venues' network the signer signs for (Agents 3): the same variable as the signer's; testnet only in development. */
  SIGNER_VENUE_NETWORK: z.enum(['mainnet', 'testnet', '']).optional(),
  /** The platform's Telegram bot (ADR 0043), without the @; only the worker holds its token. */
  TELEGRAM_BOT_USERNAME: z.union([z.string().regex(/^\w{5,32}$/), z.literal('')]).optional(),
  /** The folder of the nightly database backups, mounted read-only (ADR 0013); unset in development. */
  BACKUP_DIR: z.string().optional(),
});

export interface SessionPolicy {
  /** Inactivity after which the session ends. */
  idleSeconds: number;
  /** Absolute lifetime, never extended. */
  maxSeconds: number;
  /** How long a re-authentication unlocks sensitive actions. */
  reauthSeconds: number;
}

export interface ApiConfig {
  databaseUrl: string;
  valkeyUrl: string | undefined;
  host: string;
  port: number;
  logLevel: string;
  trustProxy: string;
  /** Exact origin of the web app: WebAuthn origin and CSRF check. */
  webOrigin: string;
  relyingParty: { id: string; name: string };
  session: SessionPolicy;
  authRateLimitPerMinute: number;
  exposeOpenApi: boolean;
  /** Seals exchange credentials for the worker (ADR 0027); undefined: exchanges are off. */
  exchangeSealKey: string | undefined;
  /** Where the signer listens and its bearer token; undefined: managed wallets are unavailable. */
  signer: { url: string; token: string } | undefined;
  /** Username of the Telegram bot; undefined: alerts on Telegram are off. */
  telegramBot: string | undefined;
  /** The venues' network of managed wallets (Agents 3): mainnet unless set, testnet never in production. */
  venueNetwork: 'mainnet' | 'testnet';
  /** The backups' folder; undefined: the operator page shows backups as off. */
  backupDir: string | undefined;
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv): ApiConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only: values may be secrets.
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new ConfigError(`invalid configuration (see .env.example): ${problems.join('; ')}`);
  }
  const e = parsed.data;
  const signerUrl = e.SIGNER_URL === '' ? undefined : e.SIGNER_URL;
  const signerToken = e.SIGNER_API_TOKEN === '' ? undefined : e.SIGNER_API_TOKEN;
  if ((signerUrl === undefined) !== (signerToken === undefined)) {
    throw new ConfigError('invalid configuration (see .env.example): SIGNER_URL and SIGNER_API_TOKEN go together');
  }
  const venueNetwork = e.SIGNER_VENUE_NETWORK === 'testnet' ? 'testnet' : 'mainnet';
  if (venueNetwork === 'testnet' && e.NODE_ENV === 'production') {
    throw new ConfigError('invalid configuration (see .env.example): SIGNER_VENUE_NETWORK=testnet is for development');
  }
  const origin = new URL(e.WEB_ORIGIN);
  return {
    databaseUrl: e.APP_DATABASE_URL,
    valkeyUrl: e.VALKEY_URL === '' ? undefined : e.VALKEY_URL,
    host: e.API_HOST,
    port: e.API_PORT,
    logLevel: e.LOG_LEVEL,
    trustProxy: e.TRUST_PROXY,
    webOrigin: origin.origin,
    relyingParty: { id: origin.hostname, name: e.RP_NAME },
    session: {
      idleSeconds: e.SESSION_IDLE_MINUTES * 60,
      maxSeconds: e.SESSION_MAX_HOURS * 3600,
      reauthSeconds: e.REAUTH_MINUTES * 60,
    },
    authRateLimitPerMinute: e.AUTH_RATE_LIMIT_PER_MINUTE,
    exposeOpenApi: e.NODE_ENV !== 'production',
    exchangeSealKey: e.EXCHANGE_SEAL_PUBLIC_KEY === '' ? undefined : e.EXCHANGE_SEAL_PUBLIC_KEY,
    signer: signerUrl !== undefined && signerToken !== undefined ? { url: signerUrl, token: signerToken } : undefined,
    telegramBot: e.TELEGRAM_BOT_USERNAME === '' ? undefined : e.TELEGRAM_BOT_USERNAME,
    venueNetwork,
    backupDir: e.BACKUP_DIR === '' ? undefined : e.BACKUP_DIR,
  };
}
