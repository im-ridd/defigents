import { describe, expect, it } from 'vitest';
import type { AssetId } from '../ids/caip.ts';
import {
  bySwapPopularity,
  canSwapCoins,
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
  delivers: true,
  takesDeposits: true,
  verified: true,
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

  it('knows which services take a coin at a deposit address, and forgets it with their list', () => {
    const near = { provider: 'near-intents', coins: [listed()] };
    const relay = { provider: 'relay', coins: [listed({ takesDeposits: false })] };
    const { coins } = mergeSwapCoins([], [near, relay]);
    const pepe = find(coins, PEPE);
    expect(pepe).toMatchObject({ offeredBy: ['near-intents', 'relay'], takenBy: ['near-intents'] });
    // Relay did not answer: it still delivers the coin, and nobody takes it.
    const after = find(mergeSwapCoins(coins, [{ ...near, coins: [] }]).coins, PEPE);
    expect(after).toMatchObject({ offeredBy: ['relay'], takenBy: [] });
  });

  it('swaps two coins only through a service that takes one and delivers the other', () => {
    const coin = (offeredBy: string[], takenBy: string[]): Pick<SwapCoin, 'offeredBy' | 'takenBy'> => ({
      offeredBy,
      takenBy,
    });
    const [near, relay, dead] = [coin(['near'], ['near']), coin(['relay'], []), coin([], [])];
    expect([canSwapCoins(near, near), canSwapCoins(near, relay), canSwapCoins(relay, near)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([canSwapCoins(near, dead), canSwapCoins(dead, near)]).toEqual([false, false]);
  });

  it('keeps the name of a coin that a service lists but does not swap now', () => {
    const none = { delivers: false, takesDeposits: false };
    const { coins } = mergeSwapCoins([], [{ provider: 'near-intents', coins: [listed(none)] }]);
    expect(find(coins, PEPE)).toMatchObject({ offeredBy: [], takenBy: [], names: { 'near-intents': 'near:pepe' } });
    const sold = mergeSwapCoins(coins, [{ provider: 'near-intents', coins: [listed({ delivers: false })] }]);
    expect(find(sold.coins, PEPE)).toMatchObject({ offeredBy: [], takenBy: ['near-intents'] });
  });

  it('trusts a token as long as a service vouches for it', () => {
    const verified = (known: readonly SwapCoin[], ...said: boolean[]): readonly SwapCoin[] =>
      mergeSwapCoins(
        known,
        said.map((says, i) => ({ provider: ['relay', 'near-intents'][i] ?? '', coins: [listed({ verified: says })] })),
      ).coins;
    expect(find(verified([], false), PEPE)?.verified).toBe(false);
    expect(find(verified([], false, true), PEPE)?.verified).toBe(true);
    expect(find(verified(verified([], true), false), PEPE)?.verified).toBe(false);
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
      takenBy: [],
      verified: true,
    });
    const coins = [coin(1, 'USDC', 'listed'), coin(2, 'USDC', null), coin(3, 'AAVE', null), coin(4, 'ODD', null)];
    const logos = withLogos(coins, new Map([[coin(3, 'AAVE', null).asset, 'found']]));
    expect(logos.map((c) => c.logoUrl)).toEqual(['listed', 'listed', 'found', null]);
    // A token with a famous name that nobody vouches for never looks like the famous one.
    const fake = { ...coin(5, 'USDC', 'its own'), verified: false };
    expect(withLogos([...coins, fake], new Map([[fake.asset, 'found']])).at(-1)?.logoUrl).toBeNull();
  });
});

describe('the coins of the page', () => {
  it('has the coins of the code before any list was read', () => {
    const catalogue = swapCoinCatalogue([]);
    expect(new Set(catalogue.map((c) => c.asset))).toEqual(new Set(OFFERED_SWAP_COINS.map((c) => c.asset)));
    expect(catalogue.every((coin) => canSwapCoins(coin, coin))).toBe(true);
    // Once read, also a coin of the code is offered only while a service swaps it.
    const { btc } = DEPOSIT_SWAP_COINS;
    const { coins } = mergeSwapCoins([], [{ provider: 'relay', coins: [listed()] }]);
    expect(find(swapCoinCatalogue(coins), btc.asset)).toMatchObject({ offeredBy: [], takenBy: [] });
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
