import {
  compareDecimals,
  decimal,
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  divideDecimals,
  parseUnits,
  SWAP_COMPARISON_DAYS,
  SWAP_COMPARISON_HOURS_AFTER,
  SWAP_FEE_BPS,
  type AssetId,
  type DecimalString,
  type DepositSwapCoin,
  type DepositSwapQuoter,
  type PriceProvider,
} from '@defigents/core';
import type { SwapQuoteRounds, SwapQuoteSample } from '@defigents/db';
import type { Clock } from '@defigents/providers';
import { errorText, log } from '../log.ts';

/**
 * The comparison of the swap services (docs/piani/fase-swap.md, ADR 0056): what each one would
 * deliver for the same swaps, every hour for a week and then a few times a day. Quotes only, no order and no
 * funds. The services the operator turned off are asked too: the comparison tells whether they deserve it.
 */

const HOUR = 3_600_000;
/** Every hour for this long, from the first round that was saved; then with the longer step. */
const HOURLY_MS = SWAP_COMPARISON_DAYS * 24 * HOUR;
/** Places of a coin in the amount asked: some services take no more. */
const MAX_AMOUNT_DECIMALS = 8;
const MAX_DETAIL = 300;

interface Swap {
  readonly sell: DepositSwapCoin;
  readonly buy: DepositSwapCoin;
  readonly usd: number;
}

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, xmr, ethArbitrum, usdcEthereum, usdcSolana } = DEPOSIT_SWAP_COINS;
const PAIRS: readonly (readonly [DepositSwapCoin, DepositSwapCoin])[] = [
  [btc, eth],
  [btc, usdtTron],
  [eth, sol],
  [sol, usdcArbitrum],
  [usdtTron, btc],
  [usdtTron, usdcArbitrum],
  [ltc, btc],
  [btc, xmr],
  // On one network, where a direct swap of ours is compared too (ADR 0056, section 9).
  [ethArbitrum, usdcArbitrum],
  [eth, usdcEthereum],
  [sol, usdcSolana],
];
const SIZES_USD = [120, 1000, 5000];
export const COMPARED_SWAPS: readonly Swap[] = PAIRS.flatMap(([sell, buy]) =>
  SIZES_USD.map((usd) => ({ sell, buy, usd })),
);

export interface SwapQuoteStore {
  rounds(): Promise<SwapQuoteRounds | undefined>;
  save(round: Date, samples: readonly SwapQuoteSample[]): Promise<number>;
}

/** The services to compare, and what a quote needs. */
export interface SwapComparison {
  readonly quoters: readonly DepositSwapQuoter[];
  /** The market prices of the moment. */
  readonly prices: Pick<PriceProvider, 'getPrices'>;
  /** Public addresses to ask for: nothing is ever sent to them. */
  readonly addresses: ReadonlyMap<AssetId, string>;
}

export interface SwapQuoteDependencies extends SwapComparison {
  readonly store: SwapQuoteStore;
  readonly clock: Clock;
}

type Answer = Pick<SwapQuoteSample, 'expectedBuy' | 'minBuy' | 'seconds' | 'missing' | 'detail'>;

function noQuote(missing: string, detail: string | null): Answer {
  return { expectedBuy: null, minBuy: null, seconds: null, missing, detail: detail?.slice(0, MAX_DETAIL) ?? null };
}

/** The same swap asked to every service at once, right after the market prices. */
async function askEveryone(swap: Swap, deps: SwapQuoteDependencies): Promise<SwapQuoteSample[]> {
  const { sell, buy, usd } = swap;
  const { prices } = await deps.prices.getPrices({ assets: [sell.asset, buy.asset] });
  const priceOf = (coin: DepositSwapCoin): DecimalString => {
    const price = prices.find((p) => p.assetId === coin.asset)?.usd;
    if (price === undefined || compareDecimals(price, decimal('0')) <= 0) throw new Error(`no price of ${coin.symbol}`);
    return price;
  };
  const [sellPrice, buyPrice] = [priceOf(sell), priceOf(buy)];
  const whole = divideDecimals(decimal(String(usd)), sellPrice, Math.min(sell.decimals, MAX_AMOUNT_DECIMALS));
  const sellAmount = parseUnits(whole ?? '0', sell.decimals).raw;
  const askedAt = new Date(deps.clock.now());
  return Promise.all(
    deps.quoters.map(async (quoter) => {
      const appFeeBps = quoter.takesAppFee ? SWAP_FEE_BPS : 0;
      const answer = await ask(quoter, { swap, sellAmount, appFeeBps, addresses: deps.addresses });
      return {
        provider: quoter.id,
        sell: sell.asset,
        buy: buy.asset,
        usd,
        askedAt,
        sellAmount,
        sellPrice,
        buyPrice,
        appFeeBps,
        ...answer,
      };
    }),
  );
}

/** A quote, or the reason why there is none: a service that is down never stops the others. */
async function ask(
  quoter: DepositSwapQuoter,
  asked: {
    readonly swap: Swap;
    readonly sellAmount: bigint;
    readonly appFeeBps: number;
    readonly addresses: ReadonlyMap<AssetId, string>;
  },
): Promise<Answer> {
  const { sell, buy } = asked.swap;
  if (!quoter.supports(sell.asset, buy.asset)) return noQuote('unsupported', null);
  try {
    const quote = await quoter.quote({
      sell: sell.asset,
      buy: buy.asset,
      amount: asked.sellAmount,
      recipient: asked.addresses.get(buy.asset) ?? '',
      refundTo: asked.addresses.get(sell.asset) ?? '',
      appFeeBps: asked.appFeeBps,
    });
    return {
      expectedBuy: quote.expectedBuy,
      minBuy: quote.minBuy,
      seconds: quote.seconds,
      missing: null,
      detail: null,
    };
  } catch (error) {
    if (error instanceof DepositSwapRefusedError) return noQuote(error.reason, errorText(error));
    log.warn('swap quote not read', { provider: quoter.id, error: errorText(error) });
    return noQuote('unavailable', errorText(error));
  }
}

/** Whether the last round is old enough for another. One that failed was not saved: the next hour tries again. */
function isDue(rounds: SwapQuoteRounds | undefined, round: number): boolean {
  if (rounds === undefined) return true;
  const hourly = round < rounds.first.getTime() + HOURLY_MS;
  return round - rounds.last.getTime() >= (hourly ? HOUR : SWAP_COMPARISON_HOURS_AFTER * HOUR);
}

/**
 * The quotes of this hour, one swap after the other; returns the rows saved, 0 when it is too early for
 * another round. A swap without market prices is left out: nobody's fault, and nothing to compare.
 */
export async function recordSwapQuoteRound(deps: SwapQuoteDependencies): Promise<number> {
  const round = Math.floor(deps.clock.now() / HOUR) * HOUR;
  if (!isDue(await deps.store.rounds(), round)) return 0;
  const samples: SwapQuoteSample[] = [];
  let failure: unknown;
  for (const swap of COMPARED_SWAPS) {
    try {
      samples.push(...(await askEveryone(swap, deps)));
    } catch (error) {
      failure = error;
      log.warn('swap left out of the comparison', { sell: swap.sell.symbol, error: errorText(error) });
    }
  }
  if (samples.length === 0) throw failure;
  return deps.store.save(new Date(round), samples);
}
