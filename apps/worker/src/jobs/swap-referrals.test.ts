import { decimal, DEPOSIT_SWAP_COINS, depositSwapCoin, type AssetId } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { bookSwapReferrals, type DeliveredSwap } from './swap-referrals.ts';

const { usdcSolana } = DEPOSIT_SWAP_COINS;
/** 1,000 USDC, with 1% for us. */
const SWAP: DeliveredSwap = { provider: 'jupiter', sell: usdcSolana.asset, sellAmount: 1_000_000_000n, appFeeBps: 100 };
const PROVENANCE = { source: 'test', fetchedAt: new Date(0) };
const UNKNOWN = 'eip155:1/erc20:0x00000000000000000000000000000000000d09e0' as AssetId;

function harness(swaps: Readonly<Record<string, DeliveredSwap | undefined>>) {
  const booked: Record<string, string> = {};
  const asked: AssetId[] = [];
  const run = (): Promise<number> =>
    bookSwapReferrals({
      store: {
        due: () => Promise.resolve(Object.keys(swaps).map((swapId) => ({ tenantId: 't', swapId }))),
        read: ({ swapId }) => Promise.resolve(swaps[swapId]),
        book: (swapId, keptUsd) => {
          const first = !(swapId in booked);
          booked[swapId] = keptUsd;
          return Promise.resolve(first);
        },
      },
      coin: depositSwapCoin,
      prices: {
        getPrices: ({ assets }) => {
          asked.push(...assets);
          return Promise.resolve({
            prices: assets.map((assetId) => ({ assetId, usd: decimal('1'), provenance: PROVENANCE })),
            assets: [],
          });
        },
      },
    });
  return { booked, asked, run };
}

describe('the referral book', () => {
  it('gets the dollars that stayed with us of each delivered swap, once', async () => {
    const { booked, run } = harness({ one: SWAP, two: { ...SWAP, provider: 'near-intents' }, gone: undefined });
    expect(await run()).toBe(2);
    expect(booked).toEqual({ one: '10', two: '5' });
    expect(await run()).toBe(0);
  });

  it('counts nothing for a swap without a fee, and asks no price', async () => {
    const { booked, asked, run } = harness({ one: { ...SWAP, appFeeBps: 0 } });
    expect(await run()).toBe(1);
    expect([booked, asked]).toEqual([{ one: '0' }, []]);
  });

  it('leaves for later one it cannot value, and goes on', async () => {
    const { booked, run } = harness({ odd: { ...SWAP, sell: UNKNOWN }, one: SWAP });
    expect(await run()).toBe(1);
    expect(booked).toEqual({ one: '10' });
  });
});
