import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const KNOWN_KEYS = [
  'ALCHEMY_API_KEY',
  'DRPC_API_KEY',
  'BLOCKSCOUT_API_KEY',
  'ETHERSCAN_API_KEY',
  'ZERION_API_KEY',
  'HELIUS_API_KEY',
  'COINGECKO_DEMO_API_KEY',
  'GOPLUS_APP_KEY',
  'GOPLUS_APP_SECRET',
  'STEEM_NODE_URL',
  'HIVE_NODE_URL',
  'NANSEN_API_KEY',
] as const;

export type EnvKey = (typeof KNOWN_KEYS)[number];

export const REPO_ROOT = resolve(import.meta.dirname, '../../..');
export const SPIKE_ROOT = resolve(import.meta.dirname, '..');

export function loadEnv(): void {
  const path = resolve(REPO_ROOT, '.env');
  if (!existsSync(path)) {
    throw new Error(`File .env non trovato (${path}): copia .env.example in .env`);
  }
  process.loadEnvFile(path);
}

export function env(key: EnvKey): string | undefined {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
}

/** Names of the keys that are filled in, never their values. */
export function filledKeys(): EnvKey[] {
  return KNOWN_KEYS.filter((key) => env(key) !== undefined);
}

/** Removes every known secret value from a string before it is printed or written to disk. */
export function redact(text: string): string {
  let out = text;
  for (const key of KNOWN_KEYS) {
    const value = env(key);
    if (value && value.length >= 6) out = out.split(value).join('***');
  }
  return out;
}
