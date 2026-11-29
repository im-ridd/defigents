import { runMigrations } from '../migrate.ts';
import { requireEnv, runCli } from './env.ts';

runCli(async () => {
  await runMigrations(requireEnv('DATABASE_URL'));
  console.warn('Migrazioni applicate.');
});
