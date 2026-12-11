import { describe, expect, it } from 'vitest';
import {
  addWalletBody,
  airdropCardBody,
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
    // The wallets of Agents apart from the portfolio (Agents 1b).
    expect(portfolioQuery.parse({ group: 'agents' })).toEqual({ group: 'agents', includeHidden: false });
    expect(portfolioQuery.safeParse({ group: 'everything' }).success).toBe(false);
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

  it('accepts only https links on airdrop cards and bounds their lists', () => {
    const card = {
      name: ' Pacifica ',
      ticker: null,
      category: 'perp_dex',
      status: 'farming',
      chains: ['Solana'],
      raisedUsd: '12000000',
      backers: [],
      cost: null,
      why: '',
      links: [{ label: 'App', url: 'https://app.example' }],
      deadlines: [{ what: 'Snapshot', date: '2026-12-20' }],
      sourceUrl: null,
      defillama: null,
      coingecko: null,
      contracts: [],
      tasks: [],
    };
    expect(airdropCardBody.parse(card).name).toBe('Pacifica');
    expect(airdropCardBody.parse({ ...card, defillama: ' Pacifica ' }).defillama).toBe('pacifica');
    expect(airdropCardBody.safeParse({ ...card, defillama: '../evil' }).success).toBe(false);
    expect(airdropCardBody.safeParse({ ...card, coingecko: 'a/b' }).success).toBe(false);
    const contracts = (list: string[]) => airdropCardBody.safeParse({ ...card, contracts: list });
    expect(
      contracts([' 0xABCDEF0123456789abcdef0123456789ABCDEF01 ', 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu']).data
        ?.contracts,
    ).toEqual(['0xabcdef0123456789abcdef0123456789abcdef01', 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu']);
    expect(contracts(['0x123']).success).toBe(false);
    expect(contracts(['not a program!']).success).toBe(false);
    expect(contracts(Array.from({ length: 21 }, () => '0xabcdef0123456789abcdef0123456789abcdef01')).success).toBe(
      false,
    );
    const link = (url: string) => ({ ...card, links: [{ label: 'x', url }] });
    expect(airdropCardBody.safeParse(link('http://app.example')).success).toBe(false);
    expect(airdropCardBody.safeParse(link('javascript:alert(1)')).success).toBe(false);
    expect(airdropCardBody.safeParse({ ...card, raisedUsd: '-5' }).success).toBe(false);
    expect(airdropCardBody.safeParse({ ...card, deadlines: [{ what: 'x', date: '20/12/2026' }] }).success).toBe(false);
    expect(airdropCardBody.safeParse({ ...card, chains: Array.from({ length: 13 }, () => 'x') }).success).toBe(false);
  });
});
