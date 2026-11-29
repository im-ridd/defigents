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

/**
 * Enables login for the application role with a password taken from the environment.
 * Kept out of migrations so that no secret is ever committed.
 */
export async function enableAppLogin(ownerConnectionString: string, appPassword: string): Promise<void> {
  if (appPassword.length < 16) throw new Error('la password del ruolo applicativo deve avere almeno 16 caratteri');
  const client = new pg.Client({ connectionString: ownerConnectionString, application_name: 'defigents-setup' });
  await client.connect();
  try {
    // ALTER ROLE does not accept bind parameters: the literal is escaped by the driver.
    await client.query(`ALTER ROLE defigents_app WITH LOGIN PASSWORD ${client.escapeLiteral(appPassword)}`);
  } finally {
    await client.end();
  }
}
