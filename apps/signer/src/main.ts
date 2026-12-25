import { ConfigError, loadConfig } from './config.ts';
import { createPgKeyStore } from './db/pg-key-store.ts';
import { createSignerServer } from './http/server.ts';
import { jsonLogger as log } from './log.ts';
import { createVault } from './vault/vault.ts';

/**
 * The signer service (ADR 0039, 0041). It starts locked: the operator unlocks it from the operator
 * page after every restart, and until then no managed wallet can be created, imported or exported.
 */
function start(): void {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError && process.env.NODE_ENV !== 'production') {
      // Development without the signer's variables: the rest of `pnpm dev` keeps running.
      console.warn(`Signer not started: ${error.message}`);
      return;
    }
    throw error;
  }
  const store = createPgKeyStore(config.databaseUrl);
  const { network, caps, tradingKeyIps } = config;
  const vault = createVault({ store, venues: { network, caps, tradingKeyIps } });
  const server = createSignerServer({
    vault,
    apiToken: config.apiToken,
    ...(config.engineToken === undefined ? {} : { engineToken: config.engineToken }),
    log,
  });

  const shutdown = (): void => {
    vault.lock();
    server.close(() => {
      void store.close().finally(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  server.listen(config.port, config.host, () => {
    const tradingAddresses = tradingKeyIps.length;
    log('started', { host: config.host, port: config.port, state: 'locked', network, tradingAddresses });
  });
}

start();
