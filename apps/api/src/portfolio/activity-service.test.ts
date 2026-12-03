import { describe, expect, it } from 'vitest';
import { decimal } from '@defigents/core';
import { decodeCursor, encodeCursor, exactAmount, rewardOf, toActivityItem } from './activity-service.ts';

describe('activity cursor', () => {
  it('round-trips the position of the last row', () => {
    const position = { ts: new Date('2026-03-01T10:00:00.123Z'), hash: '0xabc' };
    expect(decodeCursor(encodeCursor(position))).toEqual(position);
  });

  it('ignores cursors that are not ours', () => {
    expect(decodeCursor(undefined)).toBeUndefined();
    expect(decodeCursor('not-a-cursor')).toBeUndefined();
  });
});

describe('exactAmount', () => {
  it('keeps the sign and every digit; unknown decimals give no amount', () => {
    expect(exactAmount('-1500000', 6)).toBe('-1.5');
    expect(exactAmount('123456789012345678901234567890', 18)).toBe('123456789012.34567890123456789');
    expect(exactAmount('5', null)).toBeNull();
  });
});

describe('rewardOf', () => {
  it("reads the reward of a day's total from its stored hash", () => {
    expect(rewardOf({ kind: 'reward', hash: 'virtual-delegation-2026-12-02' })).toBe('delegation');
    expect(rewardOf({ kind: 'reward', hash: 'virtual-curation-2026-12-02' })).toBe('curation');
    expect(rewardOf({ kind: 'reward', hash: 'virtual-unknown-2026-12-02' })).toBeNull();
    expect(rewardOf({ kind: 'receive', hash: 'virtual-delegation-2026-12-02' })).toBeNull();
  });
});

describe('toActivityItem', () => {
  const STEEM = 'steem:00000000000000000000000000000000';
  const VESTS = `${STEEM}/nai:000000037`;
  const NATIVE = `${STEEM}/slip44:135`;
  const row = {
    walletId: 'w',
    walletLabel: 'Main',
    chainId: STEEM,
    chainName: 'Steem',
    hash: 'virtual-author-2026-12-01',
    blockNumber: 1n,
    ts: new Date('2026-12-01T12:00:00Z'),
    kind: 'reward',
    fee: null,
    feeAssetId: NATIVE,
    counterparty: null,
    complete: true,
  };
  const meta = new Map([
    [VESTS, { id: VESTS, symbol: 'VESTS', name: 'Steem Power', decimals: 6, logoUrl: null, spam: false, priced: true }],
  ]);
  // 279.686 VESTS at 0.0001 USD, STEEM at 0.2 USD: 0.1398 SP.
  const movement = { walletId: 'w', chainId: STEEM, hash: row.hash, assetId: VESTS, delta: '279686000' };

  it('shows Steem/Hive Power in SP/HP at the current ratio, keeping the exact VESTS in raw', () => {
    const prices = new Map([
      [VESTS, decimal('0.0001')],
      [NATIVE, decimal('0.2')],
    ]);
    const item = toActivityItem(row, [movement], meta, prices);
    expect(item.movements[0]).toMatchObject({ symbol: 'SP', amount: '0.14', raw: '279686000' });
    expect(item).toMatchObject({ kind: 'reward', reward: 'author' });
  });

  it('falls back to VESTS while a price is missing', () => {
    expect(toActivityItem(row, [movement], meta).movements[0]).toMatchObject({ symbol: 'VESTS', amount: '279.686' });
  });
});
