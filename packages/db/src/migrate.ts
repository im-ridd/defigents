import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export const MIGRATIONS_FOLDER = resolve(import.meta.dirname, '../migrations');

/** Applies pending migrations. Must run as the owner role, never as the application role. */
export async function runMigrations(ownerConnectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerConnectionString, application_name: 'defigents-migrate' });
  await client.connect();
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end();
  }
}

type LoginRole = 'defigents_app' | 'defigents_signer';

async function enableLogin(ownerConnectionString: string, role: LoginRole, password: string): Promise<void> {
  if (password.length < 16) throw new Error(`the password of ${role} needs at least 16 characters`);
  const client = new pg.Client({ connectionString: ownerConnectionString, application_name: 'defigents-setup' });
  await client.connect();
  try {
    // ALTER ROLE does not accept bind parameters: the literal is escaped by the driver; the role
    // name comes from the closed list above.
    await client.query(`ALTER ROLE ${role} WITH LOGIN PASSWORD ${client.escapeLiteral(password)}`);
  } finally {
    await client.end();
  }
}

/**
 * Enables login for the application role with a password taken from the environment.
 * Kept out of migrations so that no secret is ever committed.
 */
export async function enableAppLogin(ownerConnectionString: string, appPassword: string): Promise<void> {
  await enableLogin(ownerConnectionString, 'defigents_app', appPassword);
}

/** Enables login for the signer's own role (ADR 0039), with its own password from the environment. */
export async function enableSignerLogin(ownerConnectionString: string, signerPassword: string): Promise<void> {
  await enableLogin(ownerConnectionString, 'defigents_signer', signerPassword);
}
