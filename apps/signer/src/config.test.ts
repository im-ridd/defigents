import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';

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
      host: '0.0.0.0',
      port: 3002,
    });
  });

  it('names what is missing without printing values', () => {
    const attempt = () => loadConfig({ SIGNER_DATABASE_URL: 'not a url', SIGNER_API_TOKEN: 'short-secret' });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/SIGNER_DATABASE_URL, SIGNER_API_TOKEN/u);
    expect(attempt).not.toThrow(/short-secret/u);
  });
});
