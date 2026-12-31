import { describe, expect, it } from 'vitest';
import { lastAddress, ownWallets, walletAt } from './own-wallets.ts';

const BTC = {
  chain: 'bip122:000000000019d6689c085ae165831e93',
  asset: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
};
const USDC = { chain: 'eip155:42161', asset: 'eip155:42161/erc20:0xAF88' };

const wallet = (id: string, family: 'eip155' | 'bip122' | 'cosmos' | 'cex', address: string, managed = false) => ({
  id,
  label: id,
  family,
  address,
  managedWalletId: managed ? 'agent' : null,
});
const WALLETS = [
  wallet('small', 'eip155', '0xAa01'),
  wallet('agent', 'eip155', '0xaa02', true),
  wallet('rich', 'eip155', '0xaa03'),
  wallet('holder', 'eip155', '0xaa04'),
  wallet('btc', 'bip122', 'bc1qexample'),
  wallet('btc-account', 'bip122', 'zpub6example'),
  wallet('doge', 'bip122', 'DExample'),
  wallet('ltc', 'bip122', 'ltc1qexample'),
  wallet('thor', 'cosmos', 'thor1example'),
  wallet('exchange', 'cex', 'okx-1'),
];
const portfolio = {
  byWallet: [
    { walletId: 'rich', label: 'rich', valueUsd: '900' },
    { walletId: 'small', label: 'small', valueUsd: '5' },
    { walletId: 'holder', label: 'holder', valueUsd: '20' },
    { walletId: 'agent', label: 'agent', valueUsd: '5000' },
  ],
  assets: [{ assetId: 'eip155:42161/erc20:0xaf88', wallets: [{ walletId: 'holder', amount: '1', valueUsd: '1' }] }],
} as unknown as Parameters<typeof ownWallets>[2]['portfolios'][number];

const ids = (coin: typeof BTC, lastUsed?: string): string[] =>
  ownWallets(WALLETS, coin, { lastUsed, portfolios: [portfolio] }).map(({ id }) => id);

describe('the own wallets offered as an address', () => {
  it('are only those of the network, with exchanges and other coins of the same family left out', () => {
    expect(ids(BTC)).toEqual(['btc', 'btc-account']);
    expect(ids({ chain: 'bip122:1a91e3dace36e2be3bf030a65679fe82', asset: 'x' })).toEqual(['doge']);
    expect(ids({ chain: 'cosmos:thorchain-1', asset: 'x' })).toEqual(['thor']);
    expect(ids({ chain: 'near:mainnet', asset: 'x' })).toEqual([]);
  });

  it('start with the one used last, then those that hold the coin, then by value; Agents after them', () => {
    expect(ids(USDC)).toEqual(['holder', 'rich', 'small', 'agent']);
    expect(ids(USDC, '0xAA01')).toEqual(['small', 'holder', 'rich', 'agent']);
  });

  it('mark an account key, which is no address, and put it last', () => {
    const [first, last] = ownWallets(WALLETS, BTC, { lastUsed: 'zpub6example', portfolios: [] });
    expect([first?.extended, last?.extended]).toEqual([false, true]);
  });

  it('are known by their address, however it is written', () => {
    expect(walletAt(WALLETS, ' 0xaa01 ')?.id).toBe('small');
    expect(walletAt(WALLETS, 'BC1QEXAMPLE')).toBeUndefined();
  });
});

describe('the address used last on a network', () => {
  const swap = { sell: BTC.asset, buy: USDC.asset, recipient: 'to', refundTo: 'back' };
  it('is where the coin arrived, or where it would have come back', () => {
    expect(lastAddress([swap], USDC.chain)).toBe('to');
    expect(lastAddress([swap], BTC.chain)).toBe('back');
    expect(lastAddress([swap], 'eip155:4216')).toBeUndefined();
  });
});
