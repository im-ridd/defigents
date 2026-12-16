import type { SwapOrderStatusView, SwapTokensResponse, SwapTokenView } from '@defigents/api-contract';
import { fromBaseUnits, type SendableAsset } from './agents-send.ts';

/** One side of a swap: a coin the wallet holds or one offered to buy on the chain. */
export interface SwapAsset {
  asset: string;
  symbol: string;
  decimals: number;
  logoUrl: string | null;
  priceUsd: string | null;
  /** Held at the last scan, as a decimal; null when the wallet holds none. */
  held: string | null;
  /** The chain's own coin: fees are paid in it, so "Max" would leave nothing for them. */
  native: boolean;
}

/** A quote older than this is read again before the swap is placed. */
export const QUOTE_FRESH_MS = 30_000;

/** The slippage choices offered, in basis points (0.3%, 0.5%, 1%). */
export const SLIPPAGE_CHOICES: readonly number[] = [30, 50, 100];

const isNative = (asset: string): boolean => asset.includes('/slip44:');

/** The same asset id: EVM contracts are compared without case, Solana mints exactly. */
const sameAsset = (a: string, b: string): boolean =>
  a.startsWith('eip155:') ? a.toLowerCase() === b.toLowerCase() : a === b;

function fromHolding(holding: SendableAsset): SwapAsset {
  return {
    asset: holding.asset,
    symbol: holding.symbol,
    decimals: holding.decimals,
    logoUrl: holding.logoUrl,
    priceUsd: holding.priceUsd,
    held: holding.amount,
    native: isNative(holding.asset),
  };
}

function fromOffer(token: SwapTokenView, held: SendableAsset | undefined): SwapAsset {
  return {
    asset: token.asset,
    symbol: token.symbol,
    decimals: token.decimals,
    logoUrl: token.logoUrl ?? held?.logoUrl ?? null,
    priceUsd: token.priceUsd ?? held?.priceUsd ?? null,
    held: held?.amount ?? null,
    native: isNative(token.asset),
  };
}

/** What the wallet can sell: what it holds on the chains a route serves (highest value first). */
export function swapSellAssets(holdings: readonly SendableAsset[], offer: SwapTokensResponse): SendableAsset[] {
  const chains = new Set(offer.chains.map((c) => c.chain));
  return holdings.filter((h) => chains.has(h.chain));
}

/**
 * What the wallet can buy with `sell`: the tokens offered on its chain (the chain's coin first),
 * then the others it already holds there; never `sell` itself. A token is never found by its
 * symbol: only the curated list and the wallet's own holdings are offered.
 */
export function swapBuyAssets(
  sell: SendableAsset,
  holdings: readonly SendableAsset[],
  offer: SwapTokensResponse,
): SwapAsset[] {
  const onChain = holdings.filter((h) => h.chain === sell.chain);
  const offered = offer.chains.find((c) => c.chain === sell.chain)?.tokens ?? [];
  const list = offered.map((token) =>
    fromOffer(
      token,
      onChain.find((h) => sameAsset(h.asset, token.asset)),
    ),
  );
  for (const holding of onChain) {
    if (!list.some((a) => sameAsset(a.asset, holding.asset))) list.push(fromHolding(holding));
  }
  return list.filter((a) => !sameAsset(a.asset, sell.asset));
}

/** Significant digits of a rate: enough to compare two quotes, never a wall of digits. */
const RATE_DIGITS = 6;

/**
 * How much of `buy` one whole `sell` gives, exact up to six significant digits ("1 ETH ≈ 3,412.5 USDC"
 * reads `3412.5`). Null when the amount sold is zero.
 */
export function swapRate(
  sellUnits: string,
  sellDecimals: number,
  buyUnits: string,
  buyDecimals: number,
): string | null {
  const sold = BigInt(sellUnits);
  if (sold === 0n) return null;
  // Scaled so even a rate of 1e-12 keeps its significant digits.
  const extra = 24;
  const scaled = (BigInt(buyUnits) * 10n ** BigInt(sellDecimals + extra)) / (sold * 10n ** BigInt(buyDecimals));
  if (scaled === 0n) return '0';
  const length = scaled.toString().length;
  const drop = Math.max(0, length - RATE_DIGITS);
  const rounded = (scaled / 10n ** BigInt(drop)) * 10n ** BigInt(drop);
  return fromBaseUnits(rounded.toString(), extra);
}

/** The slippage as a percentage ("0.5%"). */
export function slippageLabel(bps: number): string {
  return `${String(bps / 100)}%`;
}

/** A quote fetched at `fetchedAt` is too old to be placed as it is. */
export function quoteIsStale(fetchedAt: number, now: number): boolean {
  return now - fetchedAt > QUOTE_FRESH_MS;
}

type Tone = 'neutral' | 'good' | 'warn' | 'bad';

const STATUS: Readonly<Record<SwapOrderStatusView, { label: string; tone: Tone; done: boolean }>> = {
  armed: { label: 'Waiting for its price', tone: 'neutral', done: false },
  pending: { label: 'Waiting to start', tone: 'neutral', done: false },
  approving: { label: 'Approving the token', tone: 'warn', done: false },
  sent: { label: 'Waiting for confirmation', tone: 'warn', done: false },
  confirmed: { label: 'Confirmed', tone: 'good', done: true },
  failed: { label: 'Failed', tone: 'bad', done: true },
  cancelled: { label: 'Cancelled', tone: 'neutral', done: true },
  expired: { label: 'Expired', tone: 'neutral', done: true },
};

/** How a swap's status is shown, and whether it can still change. */
export function swapStatus(status: SwapOrderStatusView): (typeof STATUS)[SwapOrderStatusView] {
  return STATUS[status];
}

const PROVIDERS: Readonly<Record<string, string>> = { jupiter: 'Jupiter', kyberswap: 'KyberSwap', velora: 'Velora' };

/** The name of a route's provider. */
export function providerName(provider: string): string {
  return PROVIDERS[provider] ?? provider;
}

/** An asset whose symbol and decimals are known. */
export interface KnownAsset {
  asset: string;
  symbol: string;
  decimals: number;
}

/** Symbol and decimals of an asset of a past swap: from the offer, the holdings, or nothing known. */
export function swapAssetInfo(
  asset: string,
  offer: SwapTokensResponse | undefined,
  known: readonly KnownAsset[],
): KnownAsset | undefined {
  const offered = offer?.chains.flatMap((c) => c.tokens).find((t) => sameAsset(t.asset, asset));
  return offered ?? known.find((h) => sameAsset(h.asset, asset));
}

/** What to buy first: a token for the chain's coin, the chain's coin for a token. */
export function defaultBuy(sell: SendableAsset, list: readonly SwapAsset[]): SwapAsset | undefined {
  const native = isNative(sell.asset);
  return list.find((a) => a.native !== native) ?? list[0];
}

/** `a > b` for two non-negative decimals ("512.4" > "500"), exact. */
export function decimalAbove(a: string, b: string): boolean {
  const [aWhole = '0', aFraction = ''] = a.split('.');
  const [bWhole = '0', bFraction = ''] = b.split('.');
  const places = Math.max(aFraction.length, bFraction.length);
  return BigInt(aWhole + aFraction.padEnd(places, '0')) > BigInt(bWhole + bFraction.padEnd(places, '0'));
}
