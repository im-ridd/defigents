import { describe, expect, it } from 'vitest';
import { amount, parseUnits } from '../amount.ts';
import { decimal } from '../decimal.ts';
import { parseAssetId } from '../ids/caip.ts';
import { DEPOSIT_SWAP_COINS, depositSwapCoin } from './coins.ts';
import { feeToAskBps } from './comparison.ts';
import { swapCostPercent } from './cost.ts';
import { rankDepositSwapQuotes, type DepositSwapQuote, type DepositSwapRequest } from './quote.ts';

const now = new Date(Date.UTC(2026, 11, 26, 12));
const { btc, eth, ltc } = DEPOSIT_SWAP_COINS;

const request: DepositSwapRequest = {
  sell: btc.asset,
  buy: eth.asset,
  amount: 2_000_000n,
  recipient: 'recipient',
  refundTo: 'refund',
  appFeeBps: 40,
};

function quote(provider: string, expectedBuy: bigint, overrides: Partial<DepositSwapQuote> = {}): DepositSwapQuote {
  return {
    provider,
    sell: request.sell,
    buy: request.buy,
    sellAmount: request.amount,
    expectedBuy,
    minBuy: (expectedBuy * 99n) / 100n,
    appFeeBps: request.appFeeBps,
    seconds: 600,
    expiresAt: new Date(now.getTime() + 60_000),
    ...overrides,
  };
}

const order = (quotes: readonly DepositSwapQuote[]): string[] =>
  rankDepositSwapQuotes(quotes, request, now).ranked.map((q) => q.provider);

describe('ranking of deposit swap quotes', () => {
  it('counts what comes back to the user beside what arrives', () => {
    const own = quote('own', 95n, { comesBack: { amount: 3n, worth: 6n } });
    expect(order([quote('service', 100n), own])).toEqual(['own', 'service']);
    expect(order([quote('service', 102n), own])).toEqual(['service', 'own']);
  });

  it('takes a service on trial without our fee, and nobody else', () => {
    const free = { appFeeBps: 0 };
    expect(order([quote('thorchain', 101n, free), quote('near', 102n, free), quote('a', 100n)])).toEqual([
      'thorchain',
      'a',
    ]);
    expect([feeToAskBps('thorchain', 100), feeToAskBps('near-intents', 100), feeToAskBps('relay', 100)]).toEqual([
      0, 200, 100,
    ]);
  });

  it('puts first who delivers the most, however slow', () => {
    expect(order([quote('fast', 100n, { seconds: 1 }), quote('generous', 101n, { seconds: 1000 })])).toEqual([
      'generous',
      'fast',
    ]);
  });

  it('breaks ties on time (unknown last), then on the minimum, then on the name', () => {
    const quotes = [
      quote('unknown', 1000n, { seconds: null }),
      quote('b', 1000n),
      quote('a', 1000n),
      quote('safer', 1000n, { minBuy: 995n }),
      quote('quick', 1000n, { seconds: 5 }),
    ];
    expect(order(quotes)).toEqual(['quick', 'safer', 'a', 'b', 'unknown']);
    expect(order(quotes.toReversed())).toEqual(order(quotes));
  });

  it('leaves out, with the reason, what cannot be compared or trusted', () => {
    const { ranked, excluded } = rankDepositSwapQuotes(
      [
        quote('pair', 100n, { buy: ltc.asset }),
        quote('amount', 100n, { sellAmount: 1n }),
        quote('fee', 100n, { appFeeBps: 0 }),
        quote('expired', 100n, { expiresAt: now }),
        quote('promise', 100n, { minBuy: null }),
        quote('nothing', 0n, { minBuy: 0n }),
        quote('odd', 100n, { minBuy: 101n }),
        quote('good', 100n),
      ],
      request,
      now,
    );
    expect(ranked.map((q) => q.provider)).toEqual(['good']);
    expect(excluded).toEqual([
      { provider: 'pair', reason: 'other-pair' },
      { provider: 'amount', reason: 'other-amount' },
      { provider: 'fee', reason: 'other-fee' },
      { provider: 'expired', reason: 'expired' },
      { provider: 'promise', reason: 'no-minimum' },
      { provider: 'nothing', reason: 'inconsistent' },
      { provider: 'odd', reason: 'inconsistent' },
    ]);
  });
});

describe('cost against the market', () => {
  const sent = { amount: parseUnits('0.02', btc.decimals), price: decimal('50000') };
  const received = (eths: string) => ({ amount: parseUnits(eths, eth.decimals), price: decimal('2000') });

  it('is the share of the value sent that does not arrive', () => {
    // 0.02 BTC is worth 1000; 0.4983 ETH is worth 996.6.
    expect(swapCostPercent(sent, received('0.4983'))).toBe('0.34');
    expect(swapCostPercent(sent, received('0.5'))).toBe('0');
  });

  it('is negative when more arrives than the market gives', () => {
    expect(swapCostPercent(sent, received('0.501'))).toBe('-0.2');
  });

  it('is unknown when what is sent is worth nothing', () => {
    expect(swapCostPercent({ ...sent, amount: amount(0n, 8) }, received('1'))).toBeUndefined();
    expect(swapCostPercent({ ...sent, price: decimal('0') }, received('1'))).toBeUndefined();
  });
});

describe('coins of the comparison', () => {
  it('have valid, distinct asset ids, found by id', () => {
    const coins = Object.values(DEPOSIT_SWAP_COINS);
    expect(new Set(coins.map((c) => c.asset)).size).toBe(coins.length);
    for (const known of coins) {
      const { chainId, assetNamespace, assetReference } = parseAssetId(known.asset);
      expect(`${chainId}/${assetNamespace}:${assetReference}`).toBe(known.asset);
      expect(depositSwapCoin(known.asset)).toBe(known);
    }
  });
});
