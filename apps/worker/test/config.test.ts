import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';

const BASE = { APP_DATABASE_URL: 'postgres://app@localhost/db', VALKEY_URL: 'redis://localhost:6379' };

describe('worker config', () => {
  it('treats empty values from .env.example as defaults', () => {
    const config = loadConfig({
      ...BASE,
      SNAPSHOT_INTERVAL_MINUTES: '',
      ZERION_CALLS_PER_DAY: ' ',
      ALCHEMY_API_KEY: '',
    });
    expect(config).toMatchObject({
      snapshotIntervalMs: 3_600_000,
      pricesIntervalMs: 900_000,
      discoveryIntervalMs: 86_400_000,
      zerionCallsPerDay: 2000,
      keys: { alchemy: undefined },
    });
  });

  it('reads custom intervals and keys', () => {
    const config = loadConfig({ ...BASE, PRICES_INTERVAL_MINUTES: '5', ZERION_API_KEY: ' k ' });
    expect(config.pricesIntervalMs).toBe(300_000);
    expect(config.keys.zerion).toBe('k');
  });

  it('reads the venues on mainnet unless testnet is asked, never in production (Agents 3-10f)', () => {
    expect(loadConfig(BASE).venueNetwork).toBe('mainnet');
    expect(loadConfig({ ...BASE, SIGNER_VENUE_NETWORK: '' }).venueNetwork).toBe('mainnet');
    expect(loadConfig({ ...BASE, SIGNER_VENUE_NETWORK: 'testnet' }).venueNetwork).toBe('testnet');
    expect(() => loadConfig({ ...BASE, SIGNER_VENUE_NETWORK: 'testnet', NODE_ENV: 'production' })).toThrow(ConfigError);
  });

  it('accepts own Steem/Hive nodes and refuses invalid URLs', () => {
    expect(loadConfig({ ...BASE, STEEM_NODE_URL: 'https://steem.example.test', HIVE_NODE_URL: '' }).nodes).toEqual({
      steem: 'https://steem.example.test',
      hive: undefined,
    });
    expect(() => loadConfig({ ...BASE, STEEM_NODE_URL: 'not a url' })).toThrow(/STEEM_NODE_URL/);
  });

  it('names invalid settings without printing values', () => {
    const attempt = () => loadConfig({ ...BASE, VALKEY_URL: '', SNAPSHOT_INTERVAL_MINUTES: '1' });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/VALKEY_URL.*SNAPSHOT_INTERVAL_MINUTES/);
    expect(attempt).not.toThrow(/redis:\/\//);
  });
});
