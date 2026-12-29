import type { AssetId, SwapCoin } from '@defigents/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { savedSwapCoins, saveSwapCoins } from '../src/deposit-swaps.ts';
import { swapCoins } from '../src/schema/index.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const DOGE: SwapCoin = {
  asset: 'bip122:1a91e3dace36e2be3bf030a65679fe82/slip44:3' as AssetId,
  symbol: 'DOGE',
  decimals: 8,
  network: 'Dogecoin',
  logoUrl: null,
  names: { 'near-intents': 'nep141:doge.omft.near' },
  offeredBy: ['near-intents'],
  takenBy: ['near-intents'],
  verified: true,
};
const BASE_ETH: SwapCoin = {
  asset: 'eip155:8453/slip44:60' as AssetId,
  symbol: 'ETH',
  decimals: 18,
  network: 'Base',
  logoUrl: 'https://example.org/eth.png',
  names: { relay: '8453:0x0' },
  offeredBy: ['relay'],
  takenBy: [],
  verified: false,
};

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

const saved = async (asset: AssetId): Promise<SwapCoin | undefined> =>
  (await savedSwapCoins(handle.db)).find((coin) => coin.asset === asset);

describe('the coins of the Swap page', () => {
  it('keeps the lists and brings them up to date', async () => {
    expect(await saveSwapCoins(handle.db, [DOGE, BASE_ETH])).toBe(2);
    expect(await saved(DOGE.asset)).toEqual(DOGE);
    expect(await saved(BASE_ETH.asset)).toEqual(BASE_ETH);
    const gone = { ...DOGE, logoUrl: 'https://example.org/doge.png', offeredBy: [], takenBy: [] };
    expect(await saveSwapCoins(handle.db, [gone])).toBe(1);
    expect(await saved(DOGE.asset)).toEqual(gone);
  });

  it('never changes the decimals of a coin', async () => {
    await saveSwapCoins(handle.db, [BASE_ETH]);
    expect(await saveSwapCoins(handle.db, [{ ...BASE_ETH, decimals: 6, symbol: 'FAKE' }])).toBe(0);
    expect(await saved(BASE_ETH.asset)).toEqual(BASE_ETH);
  });

  it('takes the coins of a worker on the older code, with nobody taking them as deposits', async () => {
    const { asset, symbol, decimals, network, names } = DOGE;
    const old = [{ asset, symbol, decimals, network, logo_url: null, names, offered_by: ['near-intents'] }];
    await handle.db.execute(sql`SELECT app.save_swap_coins(${JSON.stringify(old)}::jsonb)`);
    expect(await saved(asset)).toEqual({ ...DOGE, takenBy: [] });
  });

  it('refuses what cannot be a coin, and any other way to write', async () => {
    await expectDbRefusal(
      saveSwapCoins(handle.db, [{ ...DOGE, logoUrl: 'http://example.org/doge.png' }]),
      /swap_coins_values/,
    );
    await expectDbRefusal(handle.db.execute(sql`SELECT app.save_swap_coins('{}'::jsonb)`), /invalid swap coins/);
    await expectDbRefusal(handle.db.delete(swapCoins), /permission denied/);
  });
});
