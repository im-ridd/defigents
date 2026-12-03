import { describe, expect, it } from 'vitest';
import { detectWalletFamilies, nameServiceOf, resolvedCandidate } from './detect.ts';

/** Public, well-known addresses only (never the user's wallets). */
describe('detectWalletFamilies', () => {
  it.each([
    ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'eip155', '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'],
    ['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'bip122', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'],
    ['BC1QCR8TE4KR609GCAWUTMRZA0J4XV80JY8Z306FYU', 'bip122', 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'],
    // Dogecoin shares the bip122 family (ADR 0023); a public rich-list address.
    ['DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', 'bip122', 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L'],
    // Cosmos chains share one family; the prefix tells the chain (ADR 0024). Public accounts.
    ['cosmos1qe2s0gguw2khnpfteqy8mhsh5qtmmujfcwaguk', 'cosmos', 'cosmos1qe2s0gguw2khnpfteqy8mhsh5qtmmujfcwaguk'],
    ['thor1456ja57j5wasf23mhgjpskq8mwhxzxejplh0z5', 'cosmos', 'thor1456ja57j5wasf23mhgjpskq8mwhxzxejplh0z5'],
    // Kaspa: stored without its `kaspa:` prefix (ADR 0025); a public rich-list address.
    [
      'kaspa:qpzpfwcsqsxhxwup26r55fd0ghqlhyugz8cp6y3wxuddc02vcxtjg75pspnwz',
      'kaspa',
      'qpzpfwcsqsxhxwup26r55fd0ghqlhyugz8cp6y3wxuddc02vcxtjg75pspnwz',
    ],
    ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'],
    ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'solana', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
    [
      'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N',
      'ton',
      '0.83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8',
    ],
  ])('recognises %s as %s', (input, family, address) => {
    expect(detectWalletFamilies(input)).toEqual([{ family, address, name: null }]);
  });

  it('recognises Kaspa account keys (kpub), kept as they are (ADR 0025)', () => {
    const kpub =
      'kpub2K5JP5BKvfwttwv3aCdLAiF26nZugo8HA5SNv51hHCRRf5fWx8qPYjNxRBNc8tracpahrC3HpqK5VoaTS9hrT1q7LuzQL4LchptgsHhsThv';
    expect(detectWalletFamilies(kpub)).toEqual([{ family: 'kaspa', address: kpub, name: null }]);
  });

  it('recognises extended public keys as Bitcoin', () => {
    const zpub =
      'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
    expect(detectWalletFamilies(zpub).map((c) => c.family)).toEqual(['bip122']);
  });

  it('offers both Steem and Hive for an account name', () => {
    expect(detectWalletFamilies('@SteemIt')).toEqual([
      { family: 'steem', address: 'steemit', name: null },
      { family: 'hive', address: 'steemit', name: null },
    ]);
  });

  it.each([
    ['vitalik.eth', 'ENS'],
    ['jesse.base.eth', 'ENS'],
    ['bonfida.sol', 'Solana Name Service'],
    ['foundation.ton', 'TON DNS'],
    ['Brad.Crypto', 'Unstoppable Domains'],
  ])('recognises the name service of %s and never takes it for a Steem/Hive account', (name, service) => {
    expect(nameServiceOf(name)).toBe(service);
    expect(detectWalletFamilies(name)).toEqual([]);
  });

  it('leaves Steem/Hive names with dots alone', () => {
    expect(nameServiceOf('steem.dao')).toBeUndefined();
    expect(detectWalletFamilies('steem.dao').map((c) => c.family)).toEqual(['steem', 'hive']);
  });

  it.each(['', 'hello world', '0x1234', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb'])('finds nothing in "%s"', (input) => {
    expect(detectWalletFamilies(input)).toEqual([]);
  });
});

describe('resolvedCandidate', () => {
  it('stores the address a name resolved to in the normal form of its family', () => {
    expect(resolvedCandidate('eip155', '0xD8DA6BF26964AF9D7EED9E03E53415D37AA96045', 'vitalik.eth')).toEqual({
      family: 'eip155',
      address: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045',
      name: 'vitalik.eth',
    });
    expect(
      resolvedCandidate('ton', '0:83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8', 'foundation.ton'),
    ).toMatchObject({ family: 'ton', address: '0.83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8' });
  });

  it('refuses unknown families and addresses that do not fit the family', () => {
    expect(resolvedCandidate('cosmos', 'cosmos1abc', 'x.atom')).toBeUndefined();
    expect(resolvedCandidate('eip155', 'not-an-address', 'x.eth')).toBeUndefined();
  });
});
