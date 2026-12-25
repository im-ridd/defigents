import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';
import { DEFAULT_CAPS } from './venues/caps.ts';

const base = {
  SIGNER_DATABASE_URL: 'postgres://defigents_signer:x@postgres:5432/defigents',
  SIGNER_API_TOKEN: 'a'.repeat(32),
};

describe('signer configuration', () => {
  it('reads the database URL, the token and the listening address', () => {
    expect(
      loadConfig({
        SIGNER_DATABASE_URL: 'postgres://defigents_signer:x@postgres:5432/defigents',
        SIGNER_API_TOKEN: 'a'.repeat(32),
        SIGNER_HOST: '0.0.0.0',
      }),
    ).toEqual({
      databaseUrl: 'postgres://defigents_signer:x@postgres:5432/defigents',
      apiToken: 'a'.repeat(32),
      engineToken: undefined,
      host: '0.0.0.0',
      port: 3002,
      network: 'mainnet',
      caps: DEFAULT_CAPS,
      tradingKeyIps: [],
    });
  });

  it('reads the engine token, the venue network and the caps', () => {
    const config = loadConfig({
      ...base,
      SIGNER_ENGINE_TOKEN: 'b'.repeat(32),
      SIGNER_VENUE_NETWORK: 'testnet',
      SIGNER_MAX_ORDER_NOTIONAL: '250.5',
      SIGNER_MAX_DAILY_NOTIONAL: '1000',
      SIGNER_MAX_ORDERS_PER_MINUTE: '5',
    });
    expect(config).toMatchObject({ engineToken: 'b'.repeat(32), network: 'testnet' });
    expect(config.caps).toEqual({
      maxOrderNotional: 250_500_000_000_000_000_000n,
      maxDailyNotional: 1000n * 10n ** 18n,
      maxOpeningPerMinute: 5,
    });
    const empty = loadConfig({
      ...base,
      SIGNER_ENGINE_TOKEN: '',
      SIGNER_VENUE_NETWORK: '',
      SIGNER_MAX_ORDER_NOTIONAL: '',
      SIGNER_MAX_ORDERS_PER_MINUTE: '',
    });
    expect(empty).toMatchObject({ engineToken: undefined, network: 'mainnet', caps: DEFAULT_CAPS });
  });

  it('never signs for the testnet in production, nor lets the engine share the API token', () => {
    expect(() => loadConfig({ ...base, SIGNER_VENUE_NETWORK: 'testnet', NODE_ENV: 'production' })).toThrow(
      /SIGNER_VENUE_NETWORK/u,
    );
    expect(() => loadConfig({ ...base, SIGNER_ENGINE_TOKEN: base.SIGNER_API_TOKEN })).toThrow(/SIGNER_ENGINE_TOKEN/u);
    expect(() => loadConfig({ ...base, SIGNER_MAX_ORDER_NOTIONAL: '-1' })).toThrow(/SIGNER_MAX_ORDER_NOTIONAL/u);
  });

  it('reads the addresses the trading keys may work from, and refuses what is not an address', () => {
    const addresses = (SIGNER_TRADING_KEY_IPS: string) => loadConfig({ ...base, SIGNER_TRADING_KEY_IPS }).tradingKeyIps;
    expect(addresses('')).toEqual([]);
    expect(addresses('203.0.113.7, 2001:db8::1')).toEqual(['203.0.113.7', '2001:db8::1']);
    expect(() => addresses('203.0.113.7,example.com')).toThrow(/SIGNER_TRADING_KEY_IPS/u);
    expect(() => addresses('203.0.113.0/24')).toThrow(/SIGNER_TRADING_KEY_IPS/u);
    expect(() => addresses(Array.from({ length: 11 }, (_, i) => `203.0.113.${String(i)}`).join(','))).toThrow(
      /SIGNER_TRADING_KEY_IPS/u,
    );
  });

  it('names what is missing without printing values', () => {
    const attempt = () => loadConfig({ SIGNER_DATABASE_URL: 'not a url', SIGNER_API_TOKEN: 'short-secret' });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/SIGNER_DATABASE_URL, SIGNER_API_TOKEN/u);
    expect(attempt).not.toThrow(/short-secret/u);
  });
});
