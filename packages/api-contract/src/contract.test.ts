import { describe, expect, it } from 'vitest';
import {
  addWalletBody,
  auditQuery,
  authenticationCredential,
  historyQuery,
  portfolioQuery,
  setupOptionsBody,
  updateWalletBody,
} from './index.ts';

describe('API contract', () => {
  it('coerces and bounds audit pagination', () => {
    expect(auditQuery.parse({})).toEqual({ limit: 50 });
    expect(auditQuery.parse({ before: '12', limit: '10' })).toEqual({ before: 12, limit: 10 });
    expect(auditQuery.safeParse({ limit: '1000' }).success).toBe(false);
  });

  it('trims labels and refuses empty ones', () => {
    const body = { token: 'x'.repeat(43), displayName: '  Ale  ', workspaceName: 'Personale' };
    expect(setupOptionsBody.parse(body).displayName).toBe('Ale');
    expect(setupOptionsBody.safeParse({ ...body, displayName: '   ' }).success).toBe(false);
  });

  it('accepts only base64url in WebAuthn payloads', () => {
    const credential = {
      id: 'abc_-',
      rawId: 'abc_-',
      type: 'public-key',
      response: { clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA' },
    };
    expect(authenticationCredential.safeParse(credential).success).toBe(true);
    const tampered = { ...credential, response: { ...credential.response, signature: 'AA==' } };
    expect(authenticationCredential.safeParse(tampered).success).toBe(false);
  });

  it('parses portfolio and history queries with safe defaults', () => {
    expect(portfolioQuery.parse({})).toEqual({ includeHidden: false });
    expect(portfolioQuery.parse({ includeHidden: 'true' })).toEqual({ includeHidden: true });
    expect(portfolioQuery.safeParse({ walletId: 'not-a-uuid' }).success).toBe(false);
    expect(historyQuery.parse({})).toEqual({ range: '30d' });
    expect(historyQuery.safeParse({ range: '5y' }).success).toBe(false);
  });

  it('validates wallet bodies', () => {
    expect(addWalletBody.parse({ family: 'eip155', address: ' 0xabc ', label: ' Hot ' })).toEqual({
      family: 'eip155',
      address: '0xabc',
      label: 'Hot',
      tags: [],
    });
    expect(addWalletBody.safeParse({ family: 'dogecoin', address: 'x', label: 'x' }).success).toBe(false);
    expect(updateWalletBody.safeParse({}).success).toBe(false);
    expect(updateWalletBody.safeParse({ tags: Array.from({ length: 11 }, (_, i) => `t${String(i)}`) }).success).toBe(
      false,
    );
  });
});
