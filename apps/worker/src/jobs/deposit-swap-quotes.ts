import {
  DepositSwapRefusedError,
  feeToAskBps,
  keptFeeBps,
  rankDepositSwapQuotes,
  type AssetId,
  type DepositSwapOpener,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
  type Price,
  type PriceProvider,
} from '@defigents/core';
import {
  openDepositSwapData,
  quoteDepositSwapData,
  type OpenDepositSwapResult,
  type QuoteDepositSwapResult,
} from '@defigents/jobs';
import type { Clock } from '@defigents/providers';
import { errorText, log } from '../log.ts';

/**
 * The quotes of the Swap page (ADR 0056): every service asked at once, the best for the user first, with the
 * market prices of the same moment, asked with public addresses. Opening one is a job of its own.
 */

/** A service slower than this is left out: the user is waiting. */
const PATIENCE_MS = 10_000;
/** An address takes a service longer than a price. */
const OPENING_PATIENCE_MS = 15_000;

export interface DepositSwapServices {
  readonly quoters: readonly DepositSwapQuoter[];
  /** The services a swap can be opened on. */
  readonly openers: readonly DepositSwapOpener[];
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

/**
 * A quote, or why there is none: one service down never stops the others. The request says what we keep; each
 * service is asked for the fee that leaves us that, so the quotes compare on what the user receives.
 */
async function ask(quoter: DepositSwapQuoter, request: DepositSwapRequest, patienceMs: number): Promise<Answer> {
  const provider = quoter.id;
  if (!quoter.supports(request.sell, request.buy)) return { missing: { provider, reason: 'unsupported' } };
  const appFeeBps = feeToAskBps(provider, request.appFeeBps);
  try {
    const quote = await within(patienceMs, quoter.quote({ ...request, appFeeBps }));
    return { quote: { ...quote, appFeeBps: keptFeeBps(provider, quote.appFeeBps) } };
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
  const { keepBps, ...asked } = quoteDepositSwapData.parse(data);
  const [sell, buy] = [asked.sell as AssetId, asked.buy as AssetId];
  const request: DepositSwapRequest = {
    sell,
    buy,
    amount: BigInt(asked.amount),
    recipient: services.addresses.get(buy) ?? '',
    refundTo: services.addresses.get(sell) ?? '',
    appFeeBps: keepBps,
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
  const opens = (provider: string): boolean =>
    services.openers.some((opener) => opener.id === provider && opener.supports(sell, buy));
  const priceOf = (asset: AssetId): string | null => prices.find((p) => p.assetId === asset)?.usd ?? null;
  return {
    quotes: ranked.map(({ provider, expectedBuy, minBuy, seconds }) => ({
      provider,
      expectedBuy: expectedBuy.toString(),
      // The ranking leaves out the quotes without a minimum.
      minBuy: (minBuy ?? 0n).toString(),
      seconds,
      opens: opens(provider),
    })),
    missing: [
      ...answers.flatMap((a) => ('missing' in a ? [a.missing] : [])),
      ...excluded.map(({ provider }): Missing => ({ provider, reason: 'rejected' })),
    ],
    sellPrice: priceOf(sell),
    buyPrice: priceOf(buy),
  };
}

/** Makes the deposit address of a swap. An outage throws: the API then says that nothing was opened. */
export async function openDepositSwap(services: DepositSwapServices, data: unknown): Promise<OpenDepositSwapResult> {
  const { provider, sell, buy, amount, recipient, refundTo } = openDepositSwapData.parse(data);
  const opener = services.openers.find((o) => o.id === provider);
  if (opener === undefined) return { status: 'refused', reason: 'unsupported' };
  const request: DepositSwapRequest = {
    sell: sell as AssetId,
    buy: buy as AssetId,
    amount: BigInt(amount),
    recipient,
    refundTo,
    appFeeBps: 0,
  };
  try {
    const swap = await within(services.patienceMs ?? OPENING_PATIENCE_MS, opener.open(request));
    // Without a minimum the user would not know what they agree to (ADR 0056, section 3).
    if (swap.minBuy === null || swap.minBuy <= 0n) return { status: 'refused', reason: 'rejected' };
    return {
      status: 'opened',
      depositAddress: swap.depositAddress,
      reference: swap.reference,
      proof: swap.proof,
      expectedBuy: swap.expectedBuy.toString(),
      minBuy: swap.minBuy.toString(),
      seconds: swap.seconds,
      depositBefore: swap.depositBefore.toISOString(),
    };
  } catch (error) {
    if (error instanceof DepositSwapRefusedError) return { status: 'refused', reason: error.reason };
    log.warn('deposit swap not opened', { provider, error: errorText(error) });
    throw error;
  }
}
