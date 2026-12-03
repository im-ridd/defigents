import { describe, expect, it } from 'vitest';
import { parseAssetId } from '../ids/caip.ts';
import { MANUAL_COINS, manualCoin, XMR } from './manual.ts';

describe('manual coins', () => {
  it('names Monero with a CAIP id of its own chain', () => {
    expect(XMR).toBe('monero:418015bb9ae982a1975da7d79277c270/slip44:128');
    expect(parseAssetId(XMR)).toMatchObject({ assetNamespace: 'slip44', assetReference: '128' });
    expect(manualCoin(XMR)).toMatchObject({ symbol: 'XMR', decimals: 12 });
    expect(manualCoin('eip155:1/slip44:60')).toBeUndefined();
    expect(new Set(MANUAL_COINS.map((c) => c.assetId)).size).toBe(MANUAL_COINS.length);
  });
});
