import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';

const base = { APP_DATABASE_URL: 'postgres://app:secret-password@127.0.0.1:5432/defigents' };

describe('loadConfig', () => {
  it('derives the relying party from the web origin and applies safe defaults', () => {
    const config = loadConfig({ ...base, WEB_ORIGIN: 'https://app.example.com/' });
    expect(config.webOrigin).toBe('https://app.example.com');
    expect(config.relyingParty).toEqual({ id: 'app.example.com', name: 'DeFiGents' });
    expect(config.session).toEqual({ idleSeconds: 1800, maxSeconds: 43_200, reauthSeconds: 300 });
    expect(config.host).toBe('127.0.0.1');
    expect(config.valkeyUrl).toBeUndefined();
  });

  it('hides the OpenAPI document in production', () => {
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).exposeOpenApi).toBe(false);
  });

  it('names the problem without echoing secret values', () => {
    const attempt = (): unknown => loadConfig({ SESSION_IDLE_MINUTES: '1', APP_DATABASE_URL: '' });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/APP_DATABASE_URL/);
    expect(attempt).toThrow(/SESSION_IDLE_MINUTES/);
    try {
      loadConfig({ ...base, WEB_ORIGIN: 'not a url secret-password' });
    } catch (error) {
      expect(String(error)).not.toContain('secret-password');
    }
  });

  it("reads the venues' network like the signer: the mainnet unless set, the testnet never in production", () => {
    expect(loadConfig(base).venueNetwork).toBe('mainnet');
    expect(loadConfig({ ...base, SIGNER_VENUE_NETWORK: '' }).venueNetwork).toBe('mainnet');
    expect(loadConfig({ ...base, SIGNER_VENUE_NETWORK: 'testnet' }).venueNetwork).toBe('testnet');
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', SIGNER_VENUE_NETWORK: 'testnet' })).toThrow(ConfigError);
  });

  it('takes the signer only with both its address and its token', () => {
    const token = 't'.repeat(32);
    expect(loadConfig(base).signer).toBeUndefined();
    expect(loadConfig({ ...base, SIGNER_URL: '', SIGNER_API_TOKEN: '' }).signer).toBeUndefined();
    expect(loadConfig({ ...base, SIGNER_URL: 'http://localhost:3002', SIGNER_API_TOKEN: token }).signer).toEqual({
      url: 'http://localhost:3002',
      token,
    });
    expect(() => loadConfig({ ...base, SIGNER_URL: 'http://localhost:3002' })).toThrow(
      /SIGNER_URL and SIGNER_API_TOKEN/,
    );
    const short = (): unknown =>
      loadConfig({ ...base, SIGNER_URL: 'http://localhost:3002', SIGNER_API_TOKEN: 'short' });
    expect(short).toThrow(/SIGNER_API_TOKEN/);
  });
});
