import { enableAppLogin } from '../migrate.ts';
import { requireEnv, runCli } from './env.ts';

runCli(async () => {
  await enableAppLogin(requireEnv('DATABASE_URL'), requireEnv('APP_DB_PASSWORD'));
  console.warn('Ruolo defigents_app abilitato al login.');
});
