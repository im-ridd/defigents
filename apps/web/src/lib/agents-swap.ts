import type {
  SwapOrderKindView,
  SwapOrderStatusView,
  SwapTokensResponse,
  SwapTokenView,
  SwapTriggerKindView,
} from '@defigents/api-contract';
import { DEFAULT_SWAP_SLIPPAGE_BPS } from '@defigents/api-contract';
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

/**
 * The same pair the other way round (3-10g): `buy` sold for `sell`. Null when the wallet holds none
 * of `buy` on that network (nothing to sell) or the route does not serve it.
 */
export function invertedPair(
  sell: SendableAsset,
  buy: Pick<SwapAsset, 'asset'>,
  holdings: readonly SendableAsset[],
  offer: SwapTokensResponse,
): { sell: string; buy: string } | null {
  const next = swapSellAssets(holdings, offer).find((h) => sameAsset(h.asset, buy.asset));
  if (!next) return null;
  const back = swapBuyAssets(next, holdings, offer).find((b) => sameAsset(b.asset, sell.asset));
  return back ? { sell: next.asset, buy: back.asset } : null;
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
  return ratio({ units: BigInt(buyUnits), scale: buyDecimals }, { units: BigInt(sellUnits), scale: sellDecimals });
}

/** A non-negative decimal as units and scale ("12.5" → 125, 1). */
interface Scaled {
  units: bigint;
  scale: number;
}

function scaledOf(value: string): Scaled {
  const [whole = '0', fraction = ''] = value.split('.');
  return { units: BigInt(whole + fraction), scale: fraction.length };
}

/** `a ÷ b` to `digits` significant digits, rounded down; null when `b` is zero. */
function ratio(a: Scaled, b: Scaled, digits = RATE_DIGITS): string | null {
  if (b.units === 0n) return null;
  // Scaled so even a ratio of 1e-12 keeps its significant digits.
  const extra = 24;
  const scaled = (a.units * 10n ** BigInt(b.scale + extra)) / (b.units * 10n ** BigInt(a.scale));
  if (scaled === 0n) return '0';
  const drop = Math.max(0, scaled.toString().length - digits);
  const rounded = (scaled / 10n ** BigInt(drop)) * 10n ** BigInt(drop);
  return fromBaseUnits(rounded.toString(), extra);
}

/** A typed price as a decimal ("3,5" reads 3.5); null unless a positive number with at most 18 decimals. */
export function parsePrice(typed: string): string | null {
  const text = typed.trim().replace(',', '.');
  const match = /^(\d{1,30})(?:\.(\d{1,18}))?$/u.exec(text);
  if (!match || !/[1-9]/u.test(text)) return null;
  const whole = (match[1] ?? '0').replace(/^0+(?=\d)/u, '');
  const fraction = match[2] ?? '';
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

const STABLE_SYMBOLS: ReadonlySet<string> = new Set(['USDC', 'USDT', 'USDT0', 'DAI']);

/**
 * The synthetic order of a mode. A limit prices the token that is not a dollar stablecoin: selling
 * it at a price or more (`limit-sell`), or buying it at a price or less (`limit-buy`, when the
 * dollars are sold). A stop loss always prices the token sold.
 */
export function orderKindFor(mode: 'limit' | 'stop', sellSymbol: string, buySymbol: string): SwapTriggerKindView {
  if (mode === 'stop') return 'stop-loss';
  return STABLE_SYMBOLS.has(sellSymbol) && !STABLE_SYMBOLS.has(buySymbol) ? 'limit-buy' : 'limit-sell';
}

/** Which token the price is about, and in which it is counted. */
export function pricedPair(
  kind: SwapTriggerKindView,
  sellSymbol: string,
  buySymbol: string,
): { priced: string; other: string } {
  return kind === 'limit-buy' ? { priced: buySymbol, other: sellSymbol } : { priced: sellSymbol, other: buySymbol };
}

const ORDER_LABELS: Readonly<Record<SwapOrderKindView, string>> = {
  market: 'Swap',
  'limit-buy': 'Limit buy',
  'limit-sell': 'Limit sell',
  'stop-loss': 'Stop loss',
};

/** The name of a swap's kind ("Stop loss"). */
export function orderLabel(kind: SwapOrderKindView): string {
  return ORDER_LABELS[kind];
}

/** The condition of an order in words: `≥` for a limit sell, `≤` for the others. */
export function orderSign(kind: SwapTriggerKindView): '≥' | '≤' {
  return kind === 'limit-sell' ? '≥' : '≤';
}

const BPS = 10_000n;

/**
 * The worst price accepted at the trigger with the slippage chosen: lower for a sale, higher for a
 * purchase. Kept to 18 decimals, on the side of the user.
 */
export function worstPriceOf(kind: SwapTriggerKindView, trigger: string, bps: number): string {
  const t = scaledOf(trigger);
  const factor = kind === 'limit-buy' ? BPS + BigInt(bps) : BPS - BigInt(bps);
  const scale = Math.min(18, t.scale + 4);
  const units = t.units * factor * 10n ** BigInt(scale);
  const divisor = BPS * 10n ** BigInt(t.scale);
  // A sale's worst rounds up (never below what the user chose), a purchase's down.
  const exact = kind === 'limit-buy' ? units / divisor : (units + divisor - 1n) / divisor;
  return fromBaseUnits(exact.toString(), scale);
}

/** The price now, from the USD price of each token (other token per priced token). */
export function priceNow(pricedUsd: string | null, otherUsd: string | null): string | null {
  if (pricedUsd === null || otherUsd === null) return null;
  return ratio(scaledOf(pricedUsd), scaledOf(otherUsd));
}

/** What the order receives at a price for the amount sold: × for a sale, ÷ for a purchase. */
export function receivedAt(kind: SwapTriggerKindView, amount: string, price: string): string | null {
  const a = scaledOf(amount);
  const p = scaledOf(price);
  if (kind === 'limit-buy') return ratio(a, p, 8);
  return ratio({ units: a.units * p.units, scale: a.scale + p.scale }, { units: 1n, scale: 0 }, 8);
}

/** The order would fire at once at the price now. */
export function reachedNow(kind: SwapTriggerKindView, trigger: string, now: string): boolean {
  return kind === 'limit-sell' ? !decimalAbove(trigger, now) : !decimalAbove(now, trigger);
}

/** The room down to the worst price a stop loss offers: wider, so a fast fall still sells. */
const STOP_SLIPPAGE_CHOICES: readonly number[] = [100, 300, 500];
const STOP_SLIPPAGE_BPS = 300;

/** The slippage chips of an order: wider for a stop loss than for a limit. */
export function orderSlippageChoices(kind: SwapTriggerKindView): readonly number[] {
  return kind === 'stop-loss' ? STOP_SLIPPAGE_CHOICES : SLIPPAGE_CHOICES;
}

/** The slippage of an order: the one chosen when its chips offer it, else the kind's default. */
export function orderSlippage(kind: SwapTriggerKindView, chosen: number | null): number {
  if (chosen !== null && orderSlippageChoices(kind).includes(chosen)) return chosen;
  return kind === 'stop-loss' ? STOP_SLIPPAGE_BPS : DEFAULT_SWAP_SLIPPAGE_BPS;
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
