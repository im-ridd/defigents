import {
  amount as amountOf,
  decimal,
  DepositSwapRefusedError,
  divideDecimals,
  feeToAskBps,
  formatUnits,
  keepsPromise,
  keptFeeBps,
  rankDepositSwapQuotes,
  type SwapOutages,
  type SwapRequestKind,
  type AssetId,
  type DecimalString,
  type DepositSwapCoin,
  type DepositSwapOpener,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
  type OpenedDepositSwap,
  type Price,
  type PriceProvider,
} from '@defigents/core';
import {
  openDepositSwapData,
  quoteDepositSwapData,
  type OpenDepositSwapResult,
  type QuoteDepositSwapResult,
} from '@defigents/jobs';
import { ProviderError, type Clock } from '@defigents/providers';
import { errorText, log } from '../log.ts';
import { within } from './within.ts';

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
  /** A public address of the coin's network to ask for: nothing is ever sent to it. */
  readonly addressFor: (asset: AssetId) => string | undefined;
  readonly coin: (asset: AssetId) => DepositSwapCoin | undefined;
  readonly clock: Pick<Clock, 'now'>;
  /** Leaves out for a while the ones that keep failing. */
  readonly outages: SwapOutages;
  /** Told once when one starts being left out. */
  readonly onPaused?: (provider: string, kind: SwapRequestKind) => void;
  /** Milliseconds a service has to answer; for the tests. */
  readonly patienceMs?: number;
}

type Missing = QuoteDepositSwapResult['missing'][number];
type Answer = { readonly quote: DepositSwapQuote } | { readonly missing: Missing };

/**
 * Not the provider's fault: we asked too often (Relay takes five requests a minute for the same addresses), or our
 * own gate is waiting before it asks again.
 */
const isOurPace = (error: unknown): boolean =>
  error instanceof ProviderError && (error.kind === 'rate-limited' || error.kind === 'circuit-open');

/** Asks one provider and keeps count of its outages; a refusal is an answer like any other. */
async function counted<T>(
  { outages, onPaused }: Pick<DepositSwapServices, 'outages' | 'onPaused'>,
  { provider, kind }: { readonly provider: string; readonly kind: SwapRequestKind },
  answer: Promise<T>,
): Promise<T> {
  try {
    const result = await answer;
    outages.answered(provider, kind);
    return result;
  } catch (error) {
    if (error instanceof DepositSwapRefusedError) outages.answered(provider, kind);
    else if (!isOurPace(error) && outages.failed(provider, kind)) onPaused?.(provider, kind);
    throw error;
  }
}

/** Why a provider is not even asked; undefined when it is. */
function leftOut(
  quoter: DepositSwapQuoter,
  { sell, buy }: DepositSwapRequest,
  { off, outages }: { readonly off: readonly string[]; readonly outages: SwapOutages },
): Missing['reason'] | undefined {
  if (!quoter.supports(sell, buy)) return 'unsupported';
  if (off.includes(quoter.id)) return 'off';
  return outages.paused(quoter.id) ? 'paused' : undefined;
}

/**
 * A quote, or why there is none: one service down never stops the others. The request says what we keep; each
 * service is asked for the fee that leaves us that, so the quotes compare on what the user receives.
 */
async function ask(
  services: DepositSwapServices,
  quoter: DepositSwapQuoter,
  request: DepositSwapRequest,
  off: readonly string[],
): Promise<Answer> {
  const provider = quoter.id;
  const out = leftOut(quoter, request, { off, outages: services.outages });
  if (out !== undefined) return { missing: { provider, reason: out } };
  const appFeeBps = feeToAskBps(provider, request.appFeeBps);
  try {
    const asked = within(services.patienceMs ?? PATIENCE_MS, quoter.quote({ ...request, appFeeBps }));
    const quote = await counted(services, { provider, kind: 'quote' }, asked);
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

const PRICE_DECIMALS = 18;

/** Dollars of one whole coin, from what a service says some units of it are worth. */
function priceFromWorth(
  coin: DepositSwapCoin | undefined,
  units: bigint,
  worth: DecimalString | undefined,
): string | null {
  if (coin === undefined || worth === undefined || units <= 0n) return null;
  const price = divideDecimals(worth, decimal(formatUnits(amountOf(units, coin.decimals))), PRICE_DECIMALS);
  return price === undefined || price === '0' ? null : price;
}

/** The market's word first; where it has none, that of the best quote that says what the coins are worth. */
function pricesOf(
  services: DepositSwapServices,
  { sell, buy }: DepositSwapRequest,
  market: readonly Price[],
  ranked: readonly DepositSwapQuote[],
): Pick<QuoteDepositSwapResult, 'sellPrice' | 'buyPrice'> {
  const told = ranked.find((quote) => quote.worth !== undefined);
  const priceOf = (asset: AssetId): string | null => market.find((p) => p.assetId === asset)?.usd ?? null;
  return {
    sellPrice: priceOf(sell) ?? priceFromWorth(services.coin(sell), told?.sellAmount ?? 0n, told?.worth?.sent),
    buyPrice: priceOf(buy) ?? priceFromWorth(services.coin(buy), told?.expectedBuy ?? 0n, told?.worth?.received),
  };
}

export async function quoteDepositSwap(services: DepositSwapServices, data: unknown): Promise<QuoteDepositSwapResult> {
  const { keepBps, off, ...asked } = quoteDepositSwapData.parse(data);
  const [sell, buy] = [asked.sell as AssetId, asked.buy as AssetId];
  const request: DepositSwapRequest = {
    sell,
    buy,
    amount: BigInt(asked.amount),
    recipient: services.addressFor(buy) ?? '',
    refundTo: services.addressFor(sell) ?? '',
    appFeeBps: keepBps,
  };
  const [prices, answers] = await Promise.all([
    marketPrices(services, [sell, buy]),
    Promise.all(services.quoters.map((quoter) => ask(services, quoter, request, off))),
  ]);
  const { ranked, excluded } = rankDepositSwapQuotes(
    answers.flatMap((a) => ('quote' in a ? [a.quote] : [])),
    request,
    new Date(services.clock.now()),
  );
  const opens = (provider: string): boolean =>
    services.openers.some((opener) => opener.id === provider && opener.supports(sell, buy));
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
    ...pricesOf(services, request, prices, ranked),
  };
}

/** The service gives clearly less than the price the user was shown. */
class LessThanShownError extends Error {}

/** The offer, when it is still the one the user agreed to. */
async function offerAsShown(opening: Promise<OpenedDepositSwap>, shown: bigint): Promise<OpenedDepositSwap> {
  const swap = await opening;
  if (!keepsPromise(shown, swap.expectedBuy)) throw new LessThanShownError('it gives less than its own price');
  return swap;
}

/**
 * Makes the deposit address of a swap. An outage throws: the API then says that nothing was opened. A provider
 * that keeps offering less than its price counts as one that does not open, and the user gets the next best.
 */
export async function openDepositSwap(services: DepositSwapServices, data: unknown): Promise<OpenDepositSwapResult> {
  const { provider, sell, buy, amount, expectedBuy, recipient, refundTo } = openDepositSwapData.parse(data);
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
    const opening = within(services.patienceMs ?? OPENING_PATIENCE_MS, opener.open(request));
    const offer = offerAsShown(opening, BigInt(expectedBuy));
    const swap = await counted(services, { provider, kind: 'open' }, offer);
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
    if (error instanceof LessThanShownError) return { status: 'refused', reason: 'price-moved' };
    throw error;
  }
}
