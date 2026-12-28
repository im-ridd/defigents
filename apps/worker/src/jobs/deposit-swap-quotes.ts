import {
  DepositSwapRefusedError,
  rankDepositSwapQuotes,
  type AssetId,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
  type Price,
  type PriceProvider,
} from '@defigents/core';
import { quoteDepositSwapData, type QuoteDepositSwapResult } from '@defigents/jobs';
import type { Clock } from '@defigents/providers';
import { errorText, log } from '../log.ts';

/**
 * The quotes of the Swap page (ADR 0056): every service asked at once, the best for the user first, with the
 * market prices of the same moment. Nothing is opened, and the addresses asked with are public ones.
 */

/** A service slower than this is left out: the user is waiting. */
const PATIENCE_MS = 10_000;

export interface DepositSwapServices {
  readonly quoters: readonly DepositSwapQuoter[];
  readonly prices: Pick<PriceProvider, 'getPrices'>;
  /** Public addresses to ask for: nothing is ever sent to them. */
  readonly addresses: ReadonlyMap<AssetId, string>;
  readonly clock: Pick<Clock, 'now'>;
  /** Milliseconds a service has to answer; for the tests. */
  readonly patienceMs?: number;
}

type Missing = QuoteDepositSwapResult['missing'][number];
type Answer = { readonly quote: DepositSwapQuote } | { readonly missing: Missing };

/** The promise, or a failure once `ms` are over. */
async function within<T>(ms: number, answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`no answer in ${String(ms)} ms`));
    }, ms);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A quote, or why there is none: one service down never stops the others. */
async function ask(quoter: DepositSwapQuoter, request: DepositSwapRequest, patienceMs: number): Promise<Answer> {
  const provider = quoter.id;
  if (!quoter.supports(request.sell, request.buy)) return { missing: { provider, reason: 'unsupported' } };
  try {
    return { quote: await within(patienceMs, quoter.quote(request)) };
  } catch (error) {
    if (error instanceof DepositSwapRefusedError) return { missing: { provider, reason: error.reason } };
    log.warn('deposit swap quote not read', { provider, error: errorText(error) });
    return { missing: { provider, reason: 'unavailable' } };
  }
}

/** Without them the quotes are still good: only what the swap costs stays unknown. */
async function marketPrices(services: DepositSwapServices, assets: readonly AssetId[]): Promise<readonly Price[]> {
  try {
    return (await within(services.patienceMs ?? PATIENCE_MS, services.prices.getPrices({ assets }))).prices;
  } catch (error) {
    log.warn('market prices of a deposit swap not read', { error: errorText(error) });
    return [];
  }
}

export async function quoteDepositSwap(services: DepositSwapServices, data: unknown): Promise<QuoteDepositSwapResult> {
  const { appFeeBps, ...asked } = quoteDepositSwapData.parse(data);
  const [sell, buy] = [asked.sell as AssetId, asked.buy as AssetId];
  const request: DepositSwapRequest = {
    sell,
    buy,
    amount: BigInt(asked.amount),
    recipient: services.addresses.get(buy) ?? '',
    refundTo: services.addresses.get(sell) ?? '',
    appFeeBps,
  };
  const [prices, answers] = await Promise.all([
    marketPrices(services, [sell, buy]),
    Promise.all(services.quoters.map((quoter) => ask(quoter, request, services.patienceMs ?? PATIENCE_MS))),
  ]);
  const { ranked, excluded } = rankDepositSwapQuotes(
    answers.flatMap((a) => ('quote' in a ? [a.quote] : [])),
    request,
    new Date(services.clock.now()),
  );
  const priceOf = (asset: AssetId): string | null => prices.find((p) => p.assetId === asset)?.usd ?? null;
  return {
    quotes: ranked.map(({ provider, expectedBuy, minBuy, seconds }) => ({
      provider,
      expectedBuy: expectedBuy.toString(),
      // The ranking leaves out the quotes without a minimum.
      minBuy: (minBuy ?? 0n).toString(),
      seconds,
    })),
    missing: [
      ...answers.flatMap((a) => ('missing' in a ? [a.missing] : [])),
      ...excluded.map(({ provider }): Missing => ({ provider, reason: 'rejected' })),
    ],
    sellPrice: priceOf(sell),
    buyPrice: priceOf(buy),
  };
}
