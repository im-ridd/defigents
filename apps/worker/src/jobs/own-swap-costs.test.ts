import {
  decimal,
  DEPOSIT_SWAP_COINS,
  depositSwapCoin,
  parseAssetId,
  type AssetId,
  type TransactionCostReader,
} from '@defigents/core';
import type { OwnSwapCostRef } from '@defigents/db';
import { describe, expect, it } from 'vitest';
import { readOwnSwapCosts, type EndedOwnTransaction, type OwnTransactionCost } from './own-swap-costs.ts';

const { usdcArbitrum, ethArbitrum } = DEPOSIT_SWAP_COINS;
const { chainId } = parseAssetId(usdcArbitrum.asset);
const SWAP: EndedOwnTransaction = {
  chain: chainId,
  sell: usdcArbitrum.asset,
  purpose: 'swap',
  status: 'confirmed',
  amount: 30_000_000n,
  hash: '0xswap',
};

const reader = (paidFor: TransactionCostReader['paidFor']): TransactionCostReader => ({
  id: 'rpc',
  supportsChain: (chain) => chain === chainId,
  paidFor,
});
const pays = reader(() => Promise.resolve(9_000_000_000_000n));

const read = async (
  transactions: readonly EndedOwnTransaction[],
  {
    readers = [pays],
    prices = { [ethArbitrum.asset]: '2000', [usdcArbitrum.asset]: '1' },
  }: { readers?: readonly TransactionCostReader[]; prices?: Record<string, string> } = {},
) => {
  const saved = new Map<number, OwnTransactionCost>();
  const written = await readOwnSwapCosts({
    store: {
      due: () => Promise.resolve(transactions.map((_, transactionId) => ({ tenantId: 'tenant', transactionId }))),
      read: ({ transactionId }: OwnSwapCostRef) => Promise.resolve(transactions[transactionId]),
      save: ({ transactionId }: OwnSwapCostRef, cost: OwnTransactionCost) => {
        saved.set(transactionId, cost);
        return Promise.resolve();
      },
    },
    readers,
    coin: depositSwapCoin,
    prices: {
      getPrices: ({ assets }) =>
        Promise.resolve({
          prices: assets.flatMap((assetId: AssetId) => {
            const usd = prices[assetId];
            return usd === undefined
              ? []
              : [{ assetId, usd: decimal(usd), provenance: { source: 'test', fetchedAt: new Date() } }];
          }),
          assets: [],
        }),
    },
  });
  return { written, saved };
};

describe('what the transactions of our own swaps cost', () => {
  it('is read from the chain, and written in dollars', async () => {
    const { written, saved } = await read([
      SWAP,
      { ...SWAP, purpose: 'gas', amount: 50_000_000_000_000n },
      { ...SWAP, purpose: 'fee', amount: 120_000n },
      { ...SWAP, purpose: 'sweep', amount: 25_000_000_000_000n },
      { ...SWAP, purpose: 'account', amount: 50_000_000_000_000n },
      { ...SWAP, purpose: 'repay', amount: 30_000n },
    ]);
    expect(written).toBe(6);
    const cost = { paid: 9_000_000_000_000n, paidUsd: '0.018' };
    expect([...saved.values()]).toEqual([
      // What it swaps is not a cost.
      { ...cost, amountUsd: null },
      { ...cost, amountUsd: '0.1' },
      { ...cost, amountUsd: '0.12' },
      { ...cost, amountUsd: '0.05' },
      { ...cost, amountUsd: '0.1' },
      { ...cost, amountUsd: '0.03' },
    ]);
  });

  it('asks the next node when one is away or does not know the transaction', async () => {
    const away = reader(() => Promise.reject(new Error('down')));
    const unaware = reader(() => Promise.resolve(undefined));
    expect((await read([SWAP], { readers: [away, unaware, pays] })).written).toBe(1);
    expect((await read([SWAP], { readers: [away] })).saved.size).toBe(0);
    expect((await read([SWAP], { readers: [unaware] })).saved.size).toBe(0);
  });

  it('waits for the price of the coin that pays, not for the one of the coin sent', async () => {
    expect((await read([SWAP], { prices: {} })).written).toBe(0);
    const { saved } = await read([{ ...SWAP, purpose: 'fee' }], { prices: { [ethArbitrum.asset]: '2000' } });
    expect(saved.get(0)).toMatchObject({ paidUsd: '0.018', amountUsd: null });
  });

  it('goes on past one that cannot be read', async () => {
    const some = reader((_chain, hash) => (hash === 'bad' ? Promise.reject(new Error('down')) : Promise.resolve(1n)));
    const { written, saved } = await read([{ ...SWAP, hash: 'bad' }, SWAP], { readers: [some] });
    expect(written).toBe(1);
    expect([...saved.keys()]).toEqual([1]);
  });
});
