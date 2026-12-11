import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { enableAppLogin, enableSignerLogin, runMigrations } from './migrate.ts';

/**
 * Disposable PostgreSQL + TimescaleDB for integration tests (any package), migrated and with the
 * application role enabled. Same image as compose.dev.yaml, so tests exercise the real behaviour.
 * Test-only: exported as `@defigents/db/testing`, never imported by application code.
 */
const IMAGE = 'timescale/timescaledb:2.32.1-pg17';
const APP_PASSWORD = 'test-only-app-password-not-a-secret';
const SIGNER_PASSWORD = 'test-only-signer-password-not-a-secret';

export interface TestDatabase {
  /** Owner (superuser in the container): migrations, inspection, tampering. */
  ownerUrl: string;
  /** Application role: RLS applies. */
  appUrl: string;
  /** The signer's own role (ADR 0039): the sealed keys, the platform record and what it checks before signing. */
  signerUrl: string;
  stop: () => Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer(IMAGE)
    .withDatabase('defigents_test')
    .withUsername('defigents_owner')
    .withPassword('test-only-owner-password')
    .start();
  const ownerUrl = container.getConnectionUri();
  await runMigrations(ownerUrl);
  await enableAppLogin(ownerUrl, APP_PASSWORD);
  await enableSignerLogin(ownerUrl, SIGNER_PASSWORD);

  const appUrl = new URL(ownerUrl);
  appUrl.username = 'defigents_app';
  appUrl.password = APP_PASSWORD;
  const signerUrl = new URL(ownerUrl);
  signerUrl.username = 'defigents_signer';
  signerUrl.password = SIGNER_PASSWORD;
  return {
    ownerUrl,
    appUrl: appUrl.toString(),
    signerUrl: signerUrl.toString(),
    stop: async () => {
      await container.stop();
    },
  };
}

/** Runs one statement as the owner (bypasses RLS): tests use it to simulate expiry or tampering. */
export async function queryAsOwner(ownerUrl: string, text: string, params: unknown[] = []): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(text, params);
  } finally {
    await client.end();
  }
}
