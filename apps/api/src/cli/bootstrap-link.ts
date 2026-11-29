import { createBootstrapToken } from '@defigents/db';
import { randomToken, sha256Hex } from '../auth/crypto.ts';
import { redactUrls } from '../redact.ts';

/**
 * Prints a one-time link that creates a new user and workspace (the first one, for now).
 * Runs with the OWNER connection: the application role cannot create links.
 * The token travels in the URL fragment (#), so it never reaches server logs or Referer headers.
 */
const VALID_MINUTES = 30;
const DEFAULT_WEB_ORIGIN = 'http://localhost:3000';

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`variabile d'ambiente mancante: ${name} (vedi .env.example)`);
  return value;
}

async function main(): Promise<void> {
  const ownerUrl = requireEnv('DATABASE_URL');
  const configured = process.env.WEB_ORIGIN?.trim() ?? '';
  const webOrigin = new URL(configured === '' ? DEFAULT_WEB_ORIGIN : configured).origin;
  const token = randomToken();
  await createBootstrapToken(ownerUrl, sha256Hex(token), new Date(Date.now() + VALID_MINUTES * 60_000));
  process.stdout.write(
    `\nLink di attivazione (valido ${VALID_MINUTES} minuti, utilizzabile una sola volta):\n\n` +
      `  ${webOrigin}/setup#token=${token}\n\n` +
      'Aprilo nel browser dove vuoi creare la passkey. Non condividerlo.\n',
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? redactUrls(error.message) : 'errore';
  console.error(`Errore: ${message}`);
  process.exitCode = 1;
});
