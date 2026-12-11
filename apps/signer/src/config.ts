import { z } from 'zod';

/** The signer's environment. Only its own database role and the token its callers present. */
const configSchema = z.object({
  SIGNER_DATABASE_URL: z.url(),
  /** Shared with the API (and later the worker); at least 32 characters. */
  SIGNER_API_TOKEN: z.string().min(32),
  SIGNER_HOST: z.string().min(1).default('127.0.0.1'),
  SIGNER_PORT: z.coerce.number().int().min(1).max(65_535).default(3002),
});

export interface SignerConfig {
  databaseUrl: string;
  apiToken: string;
  host: string;
  port: number;
}

export class ConfigError extends Error {}

/** Reads the configuration; the error names the variables, never their values. */
export function loadConfig(env: NodeJS.ProcessEnv): SignerConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new ConfigError(`missing or invalid: ${names.join(', ')} (see .env.example)`);
  }
  return {
    databaseUrl: parsed.data.SIGNER_DATABASE_URL,
    apiToken: parsed.data.SIGNER_API_TOKEN,
    host: parsed.data.SIGNER_HOST,
    port: parsed.data.SIGNER_PORT,
  };
}
