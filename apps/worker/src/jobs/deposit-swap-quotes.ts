import {
  amount as amountOf,
  decimal,
  DepositSwapRefusedError,
  divideDecimals,
  feeToAskBps,
  formatUnits,
  isOwnSwapChain,
  isSignedRoute,
  keepsPromise,
  keptFeeBps,
  ownSwapCoin,
  parseAssetId,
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
  type Price,
  type PriceProvider,
} from '@defigents/core';
import {
  openDepositSwapData,
  quoteDepositSwapData,
  type AgreeOwnSwapResult,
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
const OPENING_PATIENCE_MS = 18_000;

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
  /** Writes the prices down for the signer, which values a swap on its own before it gives an address. */
  readonly keepPrices?: (prices: readonly Price[]) => Promise<void>;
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

function refusalOf(provider: string, { reason, minimum }: DepositSwapRefusedError): Missing {
  if (minimum === undefined) return { provider, reason };
  return { provider, reason, minimum: 'usd' in minimum ? minimum : { units: minimum.units.toString() } };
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
    if (error instanceof DepositSwapRefusedError) return { missing: refusalOf(provider, error) };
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

/** The route of a swap we would sign, where an address of ours can take the deposit (ADR 0063). */
function ownQuoterOf(
  { quoters }: Pick<DepositSwapServices, 'quoters'>,
  { provider, sell, buy }: { readonly provider: string; readonly sell: AssetId; readonly buy: AssetId },
): DepositSwapQuoter | undefined {
  const { chainId } = parseAssetId(sell);
  if (!isSignedRoute(provider) || !isOwnSwapChain(chainId) || parseAssetId(buy).chainId !== chainId) return undefined;
  return quoters.find((quoter) => quoter.id === provider && quoter.supports(sell, buy));
}

export async function quoteDepositSwap(services: DepositSwapServices, data: unknown): Promise<QuoteDepositSwapResult> {
  const { keepBps, off, recipient: arrivesAt, ...asked } = quoteDepositSwapData.parse(data);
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
    Promise.all(
      services.quoters.map((quoter) => {
        // Nobody else is told who receives before a swap is opened.
        const isOurs = ownQuoterOf(services, { provider: quoter.id, sell, buy }) !== undefined;
        return ask(services, quoter, isOurs ? { ...request, arrivesAt } : request, off);
      }),
    ),
  ]);
  const { ranked, excluded } = rankDepositSwapQuotes(
    answers.flatMap((a) => ('quote' in a ? [a.quote] : [])),
    request,
    new Date(services.clock.now()),
  );
  const opens = (provider: string): boolean =>
    services.openers.some((opener) => opener.id === provider && opener.supports(sell, buy)) ||
    ownQuoterOf(services, { provider, sell, buy }) !== undefined;
  return {
    quotes: ranked.map(({ provider, expectedBuy, minBuy, seconds, accountCost, comesBack }) => ({
      provider,
      expectedBuy: expectedBuy.toString(),
      // The ranking leaves out the quotes without a minimum.
      minBuy: (minBuy ?? 0n).toString(),
      seconds,
      opens: opens(provider),
      accountCost: accountCost?.toString() ?? null,
      comesBack: comesBack ? { amount: comesBack.amount.toString(), worth: comesBack.worth.toString() } : null,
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

/** The offer, when it is still the one the user agreed to: for `amount`, or in proportion for a little less. */
async function offerAsShown<T extends DepositSwapQuote>(
  opening: Promise<T>,
  { shown, amount }: { readonly shown: bigint; readonly amount: bigint },
): Promise<T> {
  const swap = await opening;
  if (swap.sellAmount > amount) throw new Error('it asks for more than the user agreed to send');
  if (!keepsPromise((shown * swap.sellAmount) / amount, swap.expectedBuy))
    throw new LessThanShownError('it gives less than its own price');
  return swap;
}

type RefusedOpening = Extract<OpenDepositSwapResult, { status: 'refused' }>;

/** What the user confirmed, and the price they were `shown`. */
function confirmedSwap(data: unknown): {
  readonly provider: string;
  readonly shown: bigint;
  readonly request: DepositSwapRequest;
} {
  const { provider, sell, buy, amount, expectedBuy, recipient, refundTo, keepBps, feeTo } =
    openDepositSwapData.parse(data);
  return {
    provider,
    shown: BigInt(expectedBuy),
    request: {
      sell: sell as AssetId,
      buy: buy as AssetId,
      amount: BigInt(amount),
      recipient,
      refundTo,
      appFeeBps: feeToAskBps(provider, keepBps),
      ...(feeTo !== null && { feeTo }),
    },
  };
}

interface OfferAsked<T> {
  readonly provider: string;
  readonly shown: bigint;
  /** Base units the user agreed to send. */
  readonly amount: bigint;
  readonly opening: Promise<T>;
}

/** The offer of a provider, when it is still what the user agreed to; an outage throws. */
async function offered<T extends DepositSwapQuote, R>(
  services: DepositSwapServices,
  { provider, shown, amount, opening }: OfferAsked<T>,
  accept: (offer: T, minBuy: bigint) => Promise<R>,
): Promise<R | RefusedOpening> {
  let offer: T;
  try {
    const answer = offerAsShown(within(services.patienceMs ?? OPENING_PATIENCE_MS, opening), { shown, amount });
    offer = await counted(services, { provider, kind: 'open' }, answer);
  } catch (error) {
    if (error instanceof DepositSwapRefusedError) return { status: 'refused', reason: error.reason };
    log.warn('deposit swap not opened', { provider, error: errorText(error) });
    if (error instanceof LessThanShownError) return { status: 'refused', reason: 'price-moved' };
    throw error;
  }
  // Without a minimum the user would not know what they agree to (ADR 0056, section 3).
  if (offer.minBuy === null || offer.minBuy <= 0n) return { status: 'refused', reason: 'rejected' };
  return accept(offer, offer.minBuy);
}

/**
 * Makes the deposit address of a swap. An outage throws: the API then says that nothing was opened. A provider
 * that keeps offering less than its price counts as one that does not open, and the user gets the next best.
 */
export async function openDepositSwap(services: DepositSwapServices, data: unknown): Promise<OpenDepositSwapResult> {
  const { provider, shown, request } = confirmedSwap(data);
  const opener = services.openers.find((o) => o.id === provider);
  if (opener === undefined) return { status: 'refused', reason: 'unsupported' };
  const { amount } = request;
  return offered(services, { provider, shown, amount, opening: opener.open(request) }, (swap, minBuy) =>
    Promise.resolve({
      status: 'opened' as const,
      depositAddress: swap.depositAddress,
      reference: swap.reference,
      proof: swap.proof,
      sellAmount: swap.sellAmount.toString(),
      expectedBuy: swap.expectedBuy.toString(),
      minBuy: minBuy.toString(),
      seconds: swap.seconds,
      depositBefore: swap.depositBefore.toISOString(),
    }),
  );
}

/**
 * What a swap through an address of ours would give now (ADR 0063), before the signer makes the address. The prices
 * of its coins, and of the one that pays the network, are written down first: the signer reads them there.
 */
export async function agreeOwnSwap(services: DepositSwapServices, data: unknown): Promise<AgreeOwnSwapResult> {
  const { provider, shown, request } = confirmedSwap(data);
  const { sell, buy } = request;
  const quoter = ownQuoterOf(services, { provider, sell, buy });
  if (quoter === undefined) return { status: 'refused', reason: 'unsupported' };
  const native = ownSwapCoin(parseAssetId(sell).chainId);
  const prices = marketPrices(services, [...new Set([sell, buy, ...(native === undefined ? [] : [native])])]);
  const opening = quoter.quote({ ...request, arrivesAt: request.recipient });
  return offered(services, { provider, shown, amount: request.amount, opening }, async (quote, minBuy) => {
    await services.keepPrices?.(await prices);
    return {
      status: 'agreed',
      expectedBuy: quote.expectedBuy.toString(),
      minBuy: minBuy.toString(),
      seconds: quote.seconds,
      gasKept: (quote.keeps?.gas ?? 0n).toString(),
      feeKept: (quote.keeps?.fee ?? 0n).toString(),
      feeApart: quote.keeps?.feeApart ?? false,
    };
  });
}
