import {
  approvalCall,
  assetId,
  parseAssetId,
  rankSwapQuotes,
  SwapRefusedError,
  tightenedSlippage,
  TransferRefusedError,
  type BuiltSwap,
  type ChainCallProvider,
  type ChainId,
  type SwapCall,
  type SwapQuote,
  type SwapRouteProvider,
  type SwapRequest,
  type TransferProvider,
  type UnsignedCall,
} from '@defigents/core';
import {
  chainTransactionStatusData,
  prepareSwapData,
  quoteSwapData,
  type ChainTransactionStatusResult,
  type PrepareSwapResult,
  type QuoteSwapResult,
} from '@defigents/jobs';

/**
 * Swaps of managed wallets (Agents 3-8, ADR 0042) on the worker's side: it asks the routes and the
 * chain (it holds the keys of both), and never signs. A quote for the user; for the engine, the next
 * transaction of a swap: the token's approval when the router may not take it yet, otherwise the swap
 * on a fresh route that gives at least what the mandate accepts.
 */

export interface SwapJobDeps {
  readonly routes: readonly SwapRouteProvider[];
  /** The chains' adapters, in order of preference: an outage passes to the next. */
  readonly calls: readonly ChainCallProvider[];
  readonly transfers: readonly TransferProvider[];
  readonly now: () => Date;
}

/** What it takes to build a swap: following it needs the rest. */
export type RouteDeps = Omit<SwapJobDeps, 'transfers'>;

type Refused = Extract<PrepareSwapResult, { status: 'refused' }>;

const refused = (reason: Refused['reason'], message: string): Refused => ({
  status: 'refused',
  reason,
  message: message.slice(0, 300),
});

/** A refusal said by an adapter (the user's concern); anything else is an outage and propagates. */
function refusalOf(error: unknown): Refused | undefined {
  if (error instanceof SwapRefusedError || error instanceof TransferRefusedError) {
    return refused(error.reason, error.message);
  }
  return undefined;
}

function requestOf(data: {
  chain: string;
  wallet: string;
  sell: string;
  buy: string;
  amount: string;
  slippageBps: number;
}): SwapRequest {
  const chain = data.chain as ChainId;
  const asset = (id: string) => {
    const parts = parseAssetId(id);
    if (parts.chainId !== chain) throw new TypeError('the asset is not on the chain of the swap');
    return assetId(parts.chainId, parts.assetNamespace, parts.assetReference);
  };
  return {
    chain,
    sell: asset(data.sell),
    buy: asset(data.buy),
    amount: BigInt(data.amount),
    wallet: data.wallet,
    slippageBps: data.slippageBps,
  };
}

/** The first adapter of the chain that answers; a refusal is the answer, an outage passes to the next. */
async function onChain<T>(
  calls: readonly ChainCallProvider[],
  chain: ChainId,
  run: (provider: ChainCallProvider) => Promise<T>,
): Promise<T | Refused> {
  const serving = calls.filter((p) => p.supportsChain(chain));
  if (serving.length === 0) return refused('unsupported', 'Swaps are not available on this chain');
  let outage: unknown;
  for (const provider of serving) {
    try {
      return await run(provider);
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal) return refusal;
      outage = error;
    }
  }
  throw outage;
}

interface Asked {
  quotes: SwapQuote[];
  refusals: Refused[];
}

/** Every route of the chain, at once; when all of them are down the first outage propagates. */
async function askRoutes(routes: readonly SwapRouteProvider[], request: SwapRequest): Promise<Asked> {
  const answers = await Promise.allSettled(routes.map((r) => r.quote(request)));
  const quotes: SwapQuote[] = [];
  const refusals: Refused[] = [];
  let outage: unknown;
  for (const answer of answers) {
    if (answer.status === 'fulfilled') {
      quotes.push(answer.value);
      continue;
    }
    const refusal = refusalOf(answer.reason);
    if (refusal) refusals.push(refusal);
    else outage ??= answer.reason;
  }
  if (quotes.length === 0 && refusals.length === 0) throw outage;
  return { quotes, refusals };
}

function noRoute(asked: Asked): Refused {
  return asked.refusals[0] ?? refused('no-route', 'No route was found for this swap');
}

/** What the router may already take of the token sold: everything when a chain's coin is sold. */
async function allowance(
  deps: RouteDeps,
  request: SwapRequest,
  approval: { token: string; spender: string } | null,
): Promise<bigint | Refused> {
  if (approval === null) return request.amount;
  return onChain(deps.calls, request.chain, (p) =>
    p.allowance(request.chain, approval.token, request.wallet, approval.spender),
  );
}

/** The ERC-20 token a quote sells, with its router as the spender; null for a chain's coin or Solana. */
function quotedApproval(request: SwapRequest, quote: SwapQuote): { token: string; spender: string } | null {
  const parts = parseAssetId(request.sell);
  if (parts.assetNamespace !== 'erc20') return null;
  return { token: parts.assetReference.toLowerCase(), spender: quote.router.toLowerCase() };
}

export async function quoteSwap(deps: SwapJobDeps, data: unknown): Promise<QuoteSwapResult> {
  const request = requestOf(quoteSwapData.parse(data));
  const routes = deps.routes.filter((r) => r.supportsChain(request.chain));
  if (routes.length === 0) return refused('unsupported', 'Swaps are not available on this chain');
  const asked = await askRoutes(routes, request);
  const best = rankSwapQuotes(asked.quotes, request, 1n, deps.now()).ranked[0];
  if (best === undefined) return noRoute(asked);
  const allowed = await allowance(deps, request, quotedApproval(request, best));
  if (typeof allowed !== 'bigint') return allowed;
  return {
    status: 'quoted',
    provider: best.provider,
    router: best.router,
    expectedBuy: best.expectedBuy.toString(),
    minBuy: best.minBuy.toString(),
    networkFeeInBuy: best.networkFeeInBuy?.toString() ?? null,
    approval: allowed < request.amount,
  };
}

/**
 * Quotes that give at least `minimum`. When the price moved since the user's quote, the route with
 * the most expected output is asked again with the slippage that keeps it above the minimum.
 */
interface Usable {
  ranked: readonly SwapQuote[];
  /** The request the ranked quotes were asked with (a tighter slippage when asked again). */
  request: SwapRequest;
  asked: Asked;
}

async function usableQuotes(
  deps: RouteDeps,
  routes: readonly SwapRouteProvider[],
  request: SwapRequest,
  minimum: bigint,
): Promise<Usable> {
  const asked = await askRoutes(routes, request);
  const { ranked } = rankSwapQuotes(asked.quotes, request, minimum, deps.now());
  if (ranked.length > 0) return { ranked, request, asked };
  const best = asked.quotes.toSorted((a, b) => (a.expectedBuy > b.expectedBuy ? -1 : 1))[0];
  const slippage = best && tightenedSlippage(best.expectedBuy, minimum, request.slippageBps);
  const route = best && routes.find((r) => r.id === best.provider);
  if (!slippage || !route) return { ranked: [], request, asked };
  const tighter = { ...request, slippageBps: slippage };
  try {
    const again = await route.quote(tighter);
    return { ranked: rankSwapQuotes([again], tighter, minimum, deps.now()).ranked, request: tighter, asked };
  } catch (error) {
    if (refusalOf(error) === undefined) throw error;
    return { ranked: [], request, asked };
  }
}

/** The approval the router needs before the swap: none, zero first (an old allowance), or the amount. */
function approvalNeeded(request: SwapRequest, built: BuiltSwap, allowance: bigint): bigint | undefined {
  if (built.approval === null || allowance >= request.amount) return undefined;
  return allowance > 0n ? 0n : request.amount;
}

function callFields(prepared: UnsignedCall): { transaction: string; fee: string; maxFee: string } {
  return { transaction: prepared.transaction, fee: prepared.fee.toString(), maxFee: prepared.maxFee.toString() };
}

async function prepared(deps: RouteDeps, request: SwapRequest, call: SwapCall): Promise<UnsignedCall | Refused> {
  return onChain(deps.calls, request.chain, (p) => p.prepareCall({ chain: request.chain, from: request.wallet, call }));
}

const PRICE_MOVED = 'The price moved past the worst one accepted for this swap';
/** How the routers say, when the chain tries a swap, that it would give less than its minimum (Jupiter: 0x1771). */
const BELOW_MINIMUM = /custom program error: 0x1771\b|slippage|return amount is not enough/iu;

/** A swap refused because its price moved since its route was asked, told as such. */
function swapRefusal(refusal: Refused): Refused {
  return refusal.reason === 'rejected' && BELOW_MINIMUM.test(refusal.message)
    ? refused('price-moved', PRICE_MOVED)
    : refusal;
}

/** The next transaction of a built route: its approval, or the swap itself. */
async function nextTransaction(
  deps: RouteDeps,
  request: SwapRequest,
  quote: SwapQuote,
  built: BuiltSwap,
): Promise<PrepareSwapResult> {
  const allowed = await allowance(deps, request, built.approval);
  if (typeof allowed !== 'bigint') return allowed;
  const approve = approvalNeeded(request, built, allowed);
  if (approve !== undefined && built.approval !== null) {
    const approval = { ...built.approval, amount: approve };
    const call = await prepared(deps, request, approvalCall(approval));
    if ('status' in call) return call;
    return {
      status: 'approve',
      token: approval.token,
      spender: approval.spender,
      amount: approve.toString(),
      ...callFields(call),
    };
  }
  const swap = await prepared(deps, request, built.call);
  if ('status' in swap) return swapRefusal(swap);
  return {
    status: 'ready',
    provider: built.provider,
    router: built.router,
    expectedBuy: quote.expectedBuy.toString(),
    minBuy: built.minBuy.toString(),
    ...callFields(swap),
  };
}

export function prepareSwap(deps: SwapJobDeps, data: unknown): Promise<PrepareSwapResult> {
  const parsed = prepareSwapData.parse(data);
  return nextOfSwap(deps, requestOf(parsed), BigInt(parsed.minimum));
}

/** The approval or the swap itself, on the best route that gives at least `minimum`. */
export async function nextOfSwap(deps: RouteDeps, request: SwapRequest, minimum: bigint): Promise<PrepareSwapResult> {
  const routes = deps.routes.filter((r) => r.supportsChain(request.chain));
  if (routes.length === 0) return refused('unsupported', 'Swaps are not available on this chain');
  const usable = await usableQuotes(deps, routes, request, minimum);
  if (usable.ranked.length === 0) {
    return usable.asked.quotes.length > 0 ? refused('price-moved', PRICE_MOVED) : noRoute(usable.asked);
  }
  // The best route first; one that cannot be built leaves its place to the next.
  let last: Refused = noRoute(usable.asked);
  for (const quote of usable.ranked) {
    const route = routes.find((r) => r.id === quote.provider);
    const built = route && (await buildOrRefuse(route, usable.request, quote));
    if (built === undefined) continue;
    if ('status' in built) {
      last = built;
      continue;
    }
    if (built.minBuy >= minimum) return nextTransaction(deps, usable.request, quote, built);
  }
  return last;
}

async function buildOrRefuse(
  route: SwapRouteProvider,
  request: SwapRequest,
  quote: SwapQuote,
): Promise<BuiltSwap | Refused> {
  try {
    return await route.build(request, quote);
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal === undefined) throw error;
    return refusal;
  }
}

export async function chainTransactionStatus(deps: SwapJobDeps, data: unknown): Promise<ChainTransactionStatusResult> {
  const request = chainTransactionStatusData.parse(data);
  const chain = request.chain as ChainId;
  const serving = deps.transfers.filter((p) => p.supportsChain(chain));
  if (serving.length === 0) throw new TypeError('no adapter follows transactions on this chain');
  let outage: unknown;
  for (const provider of serving) {
    try {
      return { status: await provider.status(chain, request.hash, new Date(request.sentAt)) };
    } catch (error) {
      outage = error;
    }
  }
  throw outage;
}
