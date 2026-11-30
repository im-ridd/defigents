import { describe, expect, it } from 'vitest';
import { walletAddress } from '../portfolio/wallet.ts';
import { normalizeTonAddress, tonFriendlyAddress } from './ton-address.ts';

/** TON Foundation's old public wallet: the same account in its three common forms. */
const RAW = '0:83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8';
const BOUNCEABLE = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';
const NORMALISED = '0.83dfd552e63729b472fcbcc8c45ebcc6691702558b68ec7527e1ba403a0f31a8';

describe('normalizeTonAddress', () => {
  it('turns raw and user-friendly forms into one canonical form', () => {
    expect(normalizeTonAddress(RAW)).toBe(NORMALISED);
    expect(normalizeTonAddress(RAW.toUpperCase())).toBe(NORMALISED);
    expect(normalizeTonAddress(BOUNCEABLE)).toBe(NORMALISED);
    expect(normalizeTonAddress(NORMALISED)).toBe(NORMALISED);
  });

  it('reads the masterchain workchain (-1)', () => {
    expect(normalizeTonAddress(`-1:${'a'.repeat(64)}`)).toBe(`-1.${'a'.repeat(64)}`);
  });

  it('refuses a user-friendly address with a wrong checksum', () => {
    expect(normalizeTonAddress(`${BOUNCEABLE.slice(0, -1)}M`)).toBeUndefined();
    expect(normalizeTonAddress('not an address')).toBeUndefined();
  });

  it('converts back to the bounceable user-friendly form', () => {
    expect(tonFriendlyAddress(NORMALISED)).toBe(BOUNCEABLE);
    expect(tonFriendlyAddress('0.b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe')).toBe(
      'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs',
    );
    const nonBounceable = tonFriendlyAddress(NORMALISED, false);
    expect(nonBounceable.startsWith('UQ')).toBe(true);
    expect(normalizeTonAddress(nonBounceable)).toBe(NORMALISED);
  });

  it('is the rule of the ton family in walletAddress', () => {
    expect(walletAddress('ton', BOUNCEABLE)).toEqual({ namespace: 'ton', address: NORMALISED });
  });
});
