import { enableAppLogin, enableSignerLogin } from '../migrate.ts';
import { requireEnv, runCli } from './env.ts';

runCli(async () => {
  const ownerUrl = requireEnv('DATABASE_URL');
  await enableAppLogin(ownerUrl, requireEnv('APP_DB_PASSWORD'));
  console.warn('Login enabled for defigents_app.');
  // The signer's role (ADR 0039) is optional until the signer is deployed.
  const signerPassword = process.env.SIGNER_DB_PASSWORD?.trim();
  if (signerPassword) {
    await enableSignerLogin(ownerUrl, signerPassword);
    console.warn('Login enabled for defigents_signer.');
  } else {
    console.warn('SIGNER_DB_PASSWORD not set: defigents_signer keeps no login.');
  }
});
