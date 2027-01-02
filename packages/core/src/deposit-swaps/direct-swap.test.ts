import { describe, expect, it } from 'vitest';
import { assetId, parseAssetId, type ChainId } from '../ids/caip.ts';
import { SwapRefusedError, type SwapQuote, type SwapRequest, type SwapRouteProvider } from '../trading/swap.ts';
import { DEPOSIT_SWAP_COINS } from './coins.ts';
import { DirectSwapQuotes, type OwnSwapCosts } from './direct-swap.ts';
import type { DepositSwapRequest } from './quote.ts';

const NOW = Date.UTC(2026, 11, 26, 18);
const { btc, eth, sol, ethArbitrum, usdcArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;

/** A thousand dollars of ETH on Arbitrum, with our fee. */
const REQUEST: DepositSwapRequest = {
  sell: ethArbitrum.asset,
  buy: usdcArbitrum.asset,
  amount: 640_000_000_000_000_000n,
  recipient: 'the user',
  refundTo: 'the user',
  appFeeBps: 40,
};

class Route implements SwapRouteProvider {
  readonly id: string;
  readonly asked: SwapRequest[] = [];
  readonly #family: string;
  readonly #answer: Partial<SwapQuote> | Error;

  constructor(id: string, answer: Partial<SwapQuote> | Error, family = 'eip155') {
    this.id = id;
    this.#answer = answer;
    this.#family = family;
  }

  supportsChain(chain: ChainId): boolean {
    return chain.startsWith(`${this.#family}:`);
  }

  quote(request: SwapRequest): Promise<SwapQuote> {
    this.asked.push(request);
    if (this.#answer instanceof Error) return Promise.reject(this.#answer);
    return Promise.resolve({
      provider: this.id,
      chain: request.chain,
      sell: request.sell,
      buy: request.buy,
      sellAmount: request.amount,
      expectedBuy: 1_000_000_000n,
      minBuy: 990_000_000n,
      networkFeeInBuy: 20_000n,
      router: 'router',
      expiresAt: new Date(NOW + 30_000),
      raw: null,
      ...this.#answer,
    });
  }

  build(): Promise<never> {
    return Promise.reject(new Error('nothing may be built'));
  }
}

const direct = (...routes: Route[]) => new DirectSwapQuotes({ routes, now: () => NOW });

describe('a direct swap of the deposits', () => {
  it('serves two coins of one network', () => {
    const quoter = direct(new Route('kyber', {}));
    expect(quoter.supports(ethArbitrum.asset, usdcArbitrum.asset)).toBe(true);
    expect(quoter.supports(eth.asset, usdcEthereum.asset)).toBe(true);
    expect(quoter.supports(usdcArbitrum.asset, ethArbitrum.asset)).toBe(true);
    // Another network, a network without routes, the same coin.
    expect(quoter.supports(eth.asset, usdcArbitrum.asset)).toBe(false);
    expect(quoter.supports(sol.asset, usdcSolana.asset)).toBe(false);
    expect(quoter.supports(btc.asset, btc.asset)).toBe(false);
  });

  it('takes the best route and leaves out the swap, the delivery and our fee', async () => {
    const dear = new Route('dear', { expectedBuy: 1_000_500_000n, networkFeeInBuy: 900_000n });
    const best = new Route('best', {});
    const quote = await direct(dear, best).quote(REQUEST);
    // 1,000 USDC less twice 0.02 and 0.40%.
    expect(quote).toEqual({
      provider: 'direct',
      sell: REQUEST.sell,
      buy: REQUEST.buy,
      sellAmount: REQUEST.amount,
      expectedBuy: 995_960_000n,
      minBuy: 985_960_000n,
      appFeeBps: 40,
      seconds: 60,
      expiresAt: new Date(NOW + 30_000),
    });
    expect(best.asked[0]).toMatchObject({ wallet: 'the user', amount: REQUEST.amount, slippageBps: 100 });
  });

  it('counts two transactions on Solana, whose routes do not tell the cost', async () => {
    const route = new Route('jupiter', { networkFeeInBuy: null }, 'solana');
    const request = { ...REQUEST, sell: sol.asset, buy: usdcSolana.asset, amount: 10_000_000_000n, appFeeBps: 0 };
    // 0.0001 SOL of 10, out of 1,000 USDC.
    expect((await direct(route).quote(request)).expectedBuy).toBe(999_990_000n);
    const unknown = new Route('kyber', { networkFeeInBuy: null });
    await expect(direct(unknown).quote(REQUEST)).rejects.toMatchObject({ reason: 'no-route' });
  });

  it('counts one more transaction for a token: gas to its address and an approval', async () => {
    const token = { ...REQUEST, sell: usdcArbitrum.asset, buy: ethArbitrum.asset, appFeeBps: 0 };
    expect((await direct(new Route('kyber', {})).quote(token)).expectedBuy).toBe(999_940_000n);
    const jupiter = new Route('jupiter', { networkFeeInBuy: null, expectedBuy: 16_000_000_000n }, 'solana');
    const onSolana = { ...token, sell: usdcSolana.asset, buy: sol.asset };
    // Three transactions of 50,000 lamports, straight out of the SOL that arrives.
    expect((await direct(jupiter).quote(onSolana)).expectedBuy).toBe(15_999_850_000n);
  });

  describe('that can really be opened', () => {
    const gas = { swap: 3_500_000n, send: 1_500_000n, more: 2_700_000n, reserve: 8_300_000n };
    const own = (costIn: OwnSwapCosts['costs']['costIn']): OwnSwapCosts => ({
      gas: () => Promise.resolve(gas),
      costs: { costIn },
      opening: (_chain, _asset, owner) => {
        if (owner === 'down') return Promise.reject(new Error('502'));
        return Promise.resolve(owner === 'newcomer' ? 754_475n : 0n);
      },
    });
    const opened = (route: Route, costIn: OwnSwapCosts['costs']['costIn'] = () => Promise.resolve(420_000n)) =>
      new DirectSwapQuotes({ routes: [route], now: () => NOW, own: own(costIn) });
    const jupiter = () => new Route('jupiter', { networkFeeInBuy: null }, 'solana');
    const token = { ...REQUEST, sell: usdcSolana.asset, buy: sol.asset, appFeeBps: 0 };

    it('takes from what arrives the SOL that is spent, not all that is sent to the address', async () => {
      const costIn: OwnSwapCosts['costs']['costIn'] = (_coin, { native }) => Promise.resolve(native);
      const quote = await opened(jupiter(), costIn).quote(token);
      // Six transactions of 20,000 lamports, out of 1 SOL and out of the deposit alike.
      expect([quote.expectedBuy, quote.minBuy]).toEqual([999_880_000n, 989_880_000n]);
      expect(quote.keeps).toMatchObject({ gas: (token.amount * 120_000n) / 1_000_000_000n, fee: 0n });
      expect(quote.accountCost).toBeUndefined();
    });

    it('counts the account of a token that is bought only for who has none, and tells it', async () => {
      const costIn: OwnSwapCosts['costs']['costIn'] = (_coin, { native }) => Promise.resolve(native);
      const bought = assetId(parseAssetId(sol.asset).chainId, 'token', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB');
      const quoted = async (arrivesAt?: string, buy = bought) => {
        const quote = await opened(jupiter(), costIn).quote({ ...token, buy, arrivesAt });
        return [quote.expectedBuy, quote.accountCost];
      };
      expect(await quoted('newcomer')).toEqual([1_000_000_000n - 120_000n - 754_475n, 754_475n]);
      for (const other of ['holder', undefined]) expect(await quoted(other)).toEqual([999_880_000n, undefined]);
      // SOL needs no account.
      expect(await quoted('newcomer', sol.asset)).toEqual([999_880_000n, undefined]);
      await expect(quoted('down')).rejects.toThrow('502');
    });

    it('is not offered when nobody can tell what that is worth', async () => {
      const unknown = opened(jupiter(), () => Promise.reject(new Error('no price')));
      await expect(unknown.quote(token)).rejects.toMatchObject({ reason: 'no-route' });
    });

    it('sells less of a deposit that pays for itself, and counts nothing else', async () => {
      const route = jupiter();
      const quote = await opened(route).quote({ ...token, sell: sol.asset, buy: usdcSolana.asset, amount: 10n ** 9n });
      expect(route.asked[0]?.amount).toBe(10n ** 9n - gas.reserve);
      expect(quote.expectedBuy).toBe(1_000_000_000n);
      // All that was kept but six transactions of 20,000 lamports, at the price of the swap.
      const amount = gas.reserve - 120_000n;
      expect(quote.comesBack).toEqual({ amount, worth: (1_000_000_000n * amount) / (10n ** 9n - gas.reserve) });
    });

    it('tells what comes back of a coin of an EVM network, when the route says what it costs', async () => {
      const quoted = async (answer: Partial<SwapQuote>) => {
        const route = new Route('kyber', { expectedBuy: 2_000_000_000n, ...answer });
        const { comesBack } = await opened(route).quote({ ...REQUEST, amount: 10n ** 9n + gas.reserve, appFeeBps: 0 });
        return comesBack;
      };
      // Two transactions of 2,000,000 each in what is bought are 2,000,000 of what is sold.
      const amount = gas.reserve - 2_000_000n;
      expect(await quoted({ networkFeeInBuy: 2_000_000n })).toEqual({ amount, worth: 2n * amount });
      // Dearer than what was kept: nothing is promised.
      expect(await quoted({ networkFeeInBuy: 9_000_000n })).toBeUndefined();
    });

    it('promises nothing back to who sends a token', async () => {
      expect((await opened(jupiter()).quote(token)).comesBack).toBeUndefined();
    });

    it('tells who sends SOL what the account of the recipient takes, out of what is already kept', async () => {
      const quoted = async (arrivesAt: string) => {
        const request = { ...token, sell: sol.asset, buy: usdcSolana.asset, amount: 10n ** 9n, arrivesAt };
        const { expectedBuy, accountCost } = await opened(jupiter()).quote(request);
        return [expectedBuy, accountCost];
      };
      expect(await quoted('holder')).toEqual([1_000_000_000n, undefined]);
      // 754,475 lamports at the price of this swap, and the amount stays the same.
      const told = (1_000_000_000n * 754_475n) / (10n ** 9n - gas.reserve);
      expect(await quoted('newcomer')).toEqual([1_000_000_000n, told]);
    });

    it('goes by what the route tells on an EVM network', async () => {
      const quote = await opened(new Route('kyber', {})).quote({
        ...REQUEST,
        sell: usdcArbitrum.asset,
        buy: ethArbitrum.asset,
        appFeeBps: 0,
      });
      expect(quote.expectedBuy).toBe(999_940_000n);
    });

    it('tells the part of the deposit that comes to us: the gas we put forward, and our fee', async () => {
      const evm = { ...REQUEST, sell: usdcArbitrum.asset, buy: ethArbitrum.asset, amount: 1_000_000_000n };
      const keeps = async (request: DepositSwapRequest, quoter = opened(new Route('kyber', {}))) =>
        (await quoter.quote(request)).keeps;
      // Three transactions of 0.02 out of 1,000, in the coin sent.
      expect(await keeps({ ...evm, appFeeBps: 0 })).toEqual({ gas: 60_000n, fee: 0n, feeApart: false });
      expect(await keeps({ ...evm, appFeeBps: 100 })).toEqual({ gas: 60_000n, fee: 10_000_000n, feeApart: true });
      // The network's own coin paid its gas already.
      const native = { ...token, sell: sol.asset, buy: usdcSolana.asset, amount: 10n ** 9n };
      expect(await keeps(native, opened(jupiter()))).toEqual({ gas: 0n, fee: 0n, feeApart: false });
      expect(await keeps({ ...native, appFeeBps: 100 }, opened(jupiter()))).toEqual({
        gas: 0n,
        fee: 10n ** 7n,
        feeApart: true,
      });
      expect(await keeps(evm, direct(new Route('kyber', {})))).toBeUndefined();
    });
  });

  it('tells a missing route from a provider that is down', async () => {
    const none = () => new Route('none', new SwapRefusedError('no-route', 'nothing'));
    const down = () => new Route('down', new Error('connection reset'));
    expect((await direct(none(), down(), new Route('best', {})).quote(REQUEST)).provider).toBe('direct');
    await expect(direct(none()).quote(REQUEST)).rejects.toMatchObject({ reason: 'no-route' });
    await expect(direct(none(), down()).quote(REQUEST)).rejects.toThrow('connection reset');
  });

  it('refuses what the costs would eat, and what it does not serve', async () => {
    const tiny = new Route('best', { expectedBuy: 30_000n, minBuy: 29_000n });
    await expect(direct(tiny).quote(REQUEST)).rejects.toMatchObject({ reason: 'too-small' });
    const other = { ...REQUEST, sell: btc.asset };
    await expect(direct(new Route('best', {})).quote(other)).rejects.toMatchObject({ reason: 'unsupported' });
  });
});
