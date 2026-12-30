import type { WalletSummary } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { parseTags, sumUsd, walletList } from './wallet-list.ts';

const wallet = (id: string, family: WalletSummary['family'], more: Partial<WalletSummary> = {}): WalletSummary => ({
  id,
  family,
  address: `address-of-${id}`,
  label: id,
  tags: [],
  createdAt: '2026-12-01T00:00:00Z',
  chainsCheckedAt: null,
  activeChains: [],
  lastSnapshotAt: null,
  historyPending: [],
  managedWalletId: null,
  ...more,
});

const wallets = [
  wallet('small', 'eip155'),
  wallet('big', 'eip155', { tags: ['long term'] }),
  wallet('sol', 'solana'),
  wallet('exchange', 'cex'),
  wallet('by-hand', 'manual'),
  wallet('bot', 'eip155', { managedWalletId: '00000000-0000-4000-8000-000000000001' }),
];
const values = new Map([
  ['small', '1.5'],
  ['big', '10'],
  ['sol', '100'],
  ['bot', '7'],
]);

describe('the list of the wallets', () => {
  it('groups the ones on a network, the most valuable first, and keeps the ones of Agents apart', () => {
    const list = walletList(wallets, values, '');
    expect(list.groups.map((g) => [g.wallets.map((w) => w.id), g.totalUsd])).toEqual([
      [['sol'], '100'],
      [['big', 'small'], '11.5'],
    ]);
    expect(list.managed.map((w) => w.id)).toEqual(['bot']);
    expect(list.followed).toHaveLength(5);
  });

  it('searches names, addresses and tags, whatever the case', () => {
    const found = (search: string): string[] =>
      walletList(wallets, values, search).groups.flatMap((g) => g.wallets.map((w) => w.id));
    expect(found(' LONG ')).toEqual(['big']);
    expect(found('address-of-sol')).toEqual(['sol']);
    expect(found('nothing like it')).toEqual([]);
  });

  it('sums only what is known, and reads tags once each', () => {
    expect(sumUsd(['1', undefined, '2'])).toBe('3');
    expect(sumUsd([undefined])).toBeNull();
    expect(parseTags(' hot, airdrop,,hot ')).toEqual(['hot', 'airdrop']);
  });
});
