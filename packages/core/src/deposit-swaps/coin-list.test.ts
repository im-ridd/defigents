import { describe, expect, it } from 'vitest';
import type { AssetId } from '../ids/caip.ts';
import {
  bySwapPopularity,
  isOfferedSwapCoin,
  mergeSwapCoins,
  swapCoinCatalogue,
  withLogos,
  type ListedSwapCoin,
  type SwapCoin,
} from './coin-list.ts';
import { DEPOSIT_SWAP_COINS, OFFERED_SWAP_COINS } from './coins.ts';

const PEPE = 'eip155:1/erc20:0x6982508145454ce325ddbe47a25d4ec3d2311933' as AssetId;
const listed = (over: Partial<ListedSwapCoin> = {}): ListedSwapCoin => ({
  asset: PEPE,
  symbol: 'PEPE',
  decimals: 18,
  network: 'Ethereum',
  name: 'near:pepe',
  logoUrl: null,
  ...over,
});
const find = (coins: readonly SwapCoin[], asset: AssetId): SwapCoin | undefined => coins.find((c) => c.asset === asset);

describe('the lists of the services put together', () => {
  it('makes one coin of the same contract on two services, with the first logo there is', () => {
    const { coins } = mergeSwapCoins(
      [],
      [
        { provider: 'near-intents', coins: [listed()] },
        { provider: 'relay', coins: [listed({ name: '1:0x69', symbol: 'Pepe', logoUrl: 'https://logo' })] },
      ],
    );
    expect(find(coins, PEPE)).toMatchObject({
      symbol: 'PEPE',
      logoUrl: 'https://logo',
      names: { 'near-intents': 'near:pepe', relay: '1:0x69' },
      offeredBy: ['near-intents', 'relay'],
    });
  });

  it('keeps the coins of a service that did not answer, and drops those another no longer lists', () => {
    const lists = ['near-intents', 'relay'].map((provider) => ({ provider, coins: [listed()] }));
    const { coins: before } = mergeSwapCoins([], lists);
    const { coins: after } = mergeSwapCoins(before, [{ provider: 'relay', coins: [] }]);
    // The name stays, to follow a swap already open.
    expect(find(after, PEPE)).toMatchObject({ offeredBy: ['near-intents'], names: { relay: 'near:pepe' } });
    const { coins: gone } = mergeSwapCoins(after, [{ provider: 'near-intents', coins: [] }]);
    expect(gone.filter((c) => c.asset === PEPE).map(isOfferedSwapCoin)).toEqual([false]);
  });

  it('leaves out a service whose decimals are not the ones known', () => {
    const { coins, conflicts } = mergeSwapCoins(
      [],
      [
        { provider: 'near-intents', coins: [listed()] },
        { provider: 'relay', coins: [listed({ decimals: 6 })] },
      ],
    );
    expect(find(coins, PEPE)).toMatchObject({ decimals: 18, offeredBy: ['near-intents'] });
    expect(conflicts).toEqual([{ provider: 'relay', asset: PEPE }]);
  });

  it('never lets a list change a coin of the code', () => {
    const { btc } = DEPOSIT_SWAP_COINS;
    const fake = listed({ ...btc, symbol: 'FAKE', network: 'Elsewhere' });
    const { coins, conflicts } = mergeSwapCoins([], [{ provider: 'relay', coins: [fake] }]);
    expect(find(coins, btc.asset)).toMatchObject({ symbol: 'BTC', network: 'Bitcoin', offeredBy: ['relay'] });
    expect(conflicts).toEqual([]);
    const wrong = mergeSwapCoins([], [{ provider: 'relay', coins: [listed({ ...btc, decimals: 6 })] }]);
    expect(wrong.conflicts).toHaveLength(1);
  });
});

describe('the logos', () => {
  it('come from the list, then from who knows them, then from the same symbol elsewhere', () => {
    const coin = (n: number, symbol: string, logoUrl: string | null): SwapCoin => ({
      ...listed({ asset: `${PEPE}${String(n)}` as AssetId, symbol, logoUrl }),
      names: {},
      offeredBy: ['relay'],
    });
    const coins = [coin(1, 'USDC', 'listed'), coin(2, 'USDC', null), coin(3, 'AAVE', null), coin(4, 'ODD', null)];
    const logos = withLogos(coins, new Map([[coin(3, 'AAVE', null).asset, 'found']]));
    expect(logos.map((c) => c.logoUrl)).toEqual(['listed', 'listed', 'found', null]);
  });
});

describe('the coins of the page', () => {
  it('has the coins of the code before any list was read', () => {
    const catalogue = swapCoinCatalogue([]);
    expect(new Set(catalogue.map((c) => c.asset))).toEqual(new Set(OFFERED_SWAP_COINS.map((c) => c.asset)));
    expect(catalogue.every(isOfferedSwapCoin)).toBe(true);
  });

  it('shows the known coins first, then the others by name', () => {
    const { btc, eth } = DEPOSIT_SWAP_COINS;
    const [pepe, aave] = [listed(), listed({ asset: `${PEPE}0` as AssetId, symbol: 'aave' })];
    expect([pepe, eth, aave, btc].toSorted(bySwapPopularity).map((c) => c.symbol)).toEqual([
      'BTC',
      'ETH',
      'aave',
      'PEPE',
    ]);
  });
});
