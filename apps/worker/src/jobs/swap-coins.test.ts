import { DEPOSIT_SWAP_COINS, type AssetId, type ListedSwapCoin, type SwapCoin } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { SwapCoinBook } from '../swap-coin-book.ts';
import { findSwapTokens, keepSwapToken, refreshSwapCoins, type SwapCoinSources } from './swap-coins.ts';

const DOGE: ListedSwapCoin = {
  asset: 'bip122:1a91e3dace36e2be3bf030a65679fe82/slip44:3' as AssetId,
  symbol: 'DOGE',
  decimals: 8,
  network: 'Dogecoin',
  name: 'near-doge',
  logoUrl: null,
  delivers: true,
  takesDeposits: true,
  verified: true,
};
const BASE_ETH: ListedSwapCoin = {
  asset: 'eip155:8453/slip44:60' as AssetId,
  symbol: 'ETH',
  decimals: 18,
  network: 'Base',
  name: 'relay-eth',
  logoUrl: 'https://example.org/eth.png',
  delivers: true,
  takesDeposits: false,
  verified: true,
};

const lister = (id: string, coins: readonly ListedSwapCoin[] | undefined) => ({
  id,
  list: () => (coins === undefined ? Promise.reject(new Error('down')) : Promise.resolve(coins)),
});
const logos = (found: readonly (readonly [AssetId, string])[]) => ({ logos: () => Promise.resolve(new Map(found)) });

function harness() {
  const book = new SwapCoinBook();
  let table: readonly SwapCoin[] = [];
  const shelf = {
    saved: () => Promise.resolve(table),
    save: (coins: readonly SwapCoin[]) => {
      const written = new Set(coins.map((coin) => coin.asset));
      table = [...table.filter((coin) => !written.has(coin.asset)), ...coins];
      return Promise.resolve(coins.length);
    },
    onSaved: (coins: readonly SwapCoin[]) => {
      book.replace(coins);
    },
  };
  const run = (sources: SwapCoinSources): Promise<number> => refreshSwapCoins({ ...sources, ...shelf });
  return { book, run, shelf };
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
    expect(book.takenBy('near-intents')(DOGE.asset)).toBe(true);
    expect(book.takenBy('relay')(BASE_ETH.asset)).toBe(false);
  });

  it('has the name of a coin that can only be sent, and not of one that is only listed', async () => {
    const { book, run } = harness();
    const coins = [
      { ...DOGE, delivers: false },
      { ...BASE_ETH, delivers: false },
    ];
    await run({ listers: [lister('near-intents', coins)], logos: logos([]) });
    expect(book.listedBy('near-intents')(DOGE.asset)).toBe('near-doge');
    expect(book.listedBy('near-intents')(BASE_ETH.asset)).toBeUndefined();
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

describe('a token that no list has', () => {
  const ODD: ListedSwapCoin = {
    asset: 'eip155:8453/erc20:0xabababababababababababababababababababab' as AssetId,
    symbol: 'ODD',
    decimals: 4,
    network: 'Base',
    name: '8453:0xab',
    logoUrl: null,
    delivers: true,
    takesDeposits: false,
    verified: false,
  };
  const finder = {
    id: 'relay',
    find: () => Promise.resolve([{ ...ODD, fullName: 'Odd one' }]),
    describe: (asset: AssetId) => Promise.resolve(asset === ODD.asset ? ODD : undefined),
  };

  it('is told with what tells it apart', async () => {
    const { shelf } = harness();
    const { provider, tokens } = await findSwapTokens({ ...shelf, finder }, { text: 'odd', chain: null });
    expect(provider).toBe('relay');
    expect(tokens).toMatchObject([{ asset: ODD.asset, verified: false, fullName: 'Odd one' }]);
    await expect(findSwapTokens({ ...shelf, finder }, { text: 'o', chain: null })).rejects.toThrow();
  });

  it('is kept once picked, and asked about at every reading of the lists', async () => {
    const { book, run, shelf } = harness();
    expect(await keepSwapToken({ ...shelf, finder }, { asset: ODD.asset })).toEqual({ status: 'kept' });
    expect(book.coin(ODD.asset)).toMatchObject({ symbol: 'ODD', verified: false, offeredBy: ['relay'], takenBy: [] });
    const asked: (readonly AssetId[])[] = [];
    const relay = {
      id: 'relay',
      list: (known: readonly AssetId[]) => {
        asked.push(known);
        return Promise.resolve([BASE_ETH, ODD]);
      },
    };
    // Already there: the service is not asked again.
    const silent = { ...finder, describe: () => Promise.reject(new Error('asked')) };
    expect(await keepSwapToken({ ...shelf, finder: silent }, { asset: ODD.asset })).toEqual({ status: 'kept' });
    await run({ listers: [relay], logos: logos([[ODD.asset, 'https://example.org/odd.png']]) });
    expect(asked).toEqual([[ODD.asset]]);
    expect(book.coin(ODD.asset)).toMatchObject({ offeredBy: ['relay'], logoUrl: null });
  });

  it('is not kept when the service does not swap it, or counts it otherwise', async () => {
    const { run, shelf } = harness();
    const wanted = { asset: DOGE.asset };
    expect(await keepSwapToken({ ...shelf, finder }, wanted)).toEqual({ status: 'unknown' });
    await run({ listers: [lister('near-intents', [DOGE])], logos: logos([]) });
    await run({ listers: [lister('near-intents', [])], logos: logos([]) });
    const other = { ...finder, describe: () => Promise.resolve({ ...DOGE, decimals: 6 }) };
    expect(await keepSwapToken({ ...shelf, finder: other }, wanted)).toEqual({ status: 'unknown' });
  });
});
