import { DEPOSIT_SWAP_COINS, type AssetId, type ListedSwapCoin, type SwapCoin } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { SwapCoinBook } from '../swap-coin-book.ts';
import { refreshSwapCoins, type SwapCoinSources } from './swap-coins.ts';

const DOGE: ListedSwapCoin = {
  asset: 'bip122:1a91e3dace36e2be3bf030a65679fe82/slip44:3' as AssetId,
  symbol: 'DOGE',
  decimals: 8,
  network: 'Dogecoin',
  name: 'near-doge',
  logoUrl: null,
};
const BASE_ETH: ListedSwapCoin = {
  asset: 'eip155:8453/slip44:60' as AssetId,
  symbol: 'ETH',
  decimals: 18,
  network: 'Base',
  name: 'relay-eth',
  logoUrl: 'https://example.org/eth.png',
};

const lister = (id: string, coins: readonly ListedSwapCoin[] | undefined) => ({
  id,
  list: () => (coins === undefined ? Promise.reject(new Error('down')) : Promise.resolve(coins)),
});
const logos = (found: readonly (readonly [AssetId, string])[]) => ({ logos: () => Promise.resolve(new Map(found)) });

function harness() {
  const book = new SwapCoinBook();
  let table: readonly SwapCoin[] = [];
  const run = (sources: SwapCoinSources): Promise<number> =>
    refreshSwapCoins({
      ...sources,
      saved: () => Promise.resolve(table),
      save: (coins) => {
        table = coins;
        return Promise.resolve(coins.length);
      },
      onSaved: (coins) => {
        book.replace(coins);
      },
    });
  return { book, run };
}

describe('the coins of the Swap page', () => {
  it('knows the coins of the code before any list was read', () => {
    const book = new SwapCoinBook();
    expect(book.coin(DEPOSIT_SWAP_COINS.btc.asset)?.symbol).toBe('BTC');
    expect(book.listedBy('relay')(DEPOSIT_SWAP_COINS.btc.asset)).toBeUndefined();
  });

  it('puts the lists together, with the logos found for those without', async () => {
    const { book, run } = harness();
    await run({
      listers: [lister('near-intents', [DOGE]), lister('relay', [BASE_ETH])],
      logos: logos([[DOGE.asset, 'https://example.org/doge.png']]),
    });
    expect(book.coin(DOGE.asset)).toMatchObject({ logoUrl: 'https://example.org/doge.png' });
    expect(book.listedBy('near-intents')(DOGE.asset)).toBe('near-doge');
    expect(book.listedBy('relay')(DOGE.asset)).toBeUndefined();
    expect(book.listedBy('relay')(BASE_ETH.asset)).toBe('relay-eth');
  });

  it('keeps the coins of a service that does not answer, and the name of one taken away', async () => {
    const { book, run } = harness();
    const down = { logos: () => Promise.reject(new Error('down')) };
    await run({ listers: [lister('near-intents', [DOGE]), lister('relay', [BASE_ETH])], logos: down });
    await run({
      listers: [
        lister('near-intents', undefined),
        lister('relay', [{ ...BASE_ETH, asset: DOGE.asset, decimals: 8, name: 'relay-doge' }]),
      ],
      logos: down,
    });
    expect(book.listedBy('near-intents')(DOGE.asset)).toBe('near-doge');
    // Nobody lists it any more: not for a new swap, but the open ones go on.
    expect(book.listedBy('relay')(BASE_ETH.asset)).toBeUndefined();
    expect(book.knownTo('relay')(BASE_ETH.asset)).toBe('relay-eth');
    expect(book.coin(BASE_ETH.asset)?.symbol).toBe('ETH');
  });

  it('changes nothing and fails when no list can be read', async () => {
    const { book, run } = harness();
    await run({ listers: [lister('relay', [BASE_ETH])], logos: logos([]) });
    await expect(run({ listers: [lister('relay', undefined)], logos: logos([]) })).rejects.toThrow('down');
    expect(book.listedBy('relay')(BASE_ETH.asset)).toBe('relay-eth');
  });
});
