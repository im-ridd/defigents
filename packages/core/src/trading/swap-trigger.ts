import { amount, formatUnits } from '../amount.ts';
import { compareDecimals, divideDecimals, parseDecimal, subtractDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { AssetId } from '../ids/caip.ts';
import { SWAP_CHAINS } from './swap-tokens.ts';

/**
 * Synthetic orders on swaps (Agents 3-9, ADR 0042): the engine watches a price and, when it is
 * reached, swaps inside the order's one-time mandate, whose least-bought is the user's worst price.
 *
 * A price is always "how much of the other token one priced token is worth": the priced token is
 * the one sold by a limit sell or a stop loss, the one bought by a limit buy. So "sell ETH for USDC
 * at 4000" and "buy ETH with USDC at 3000" both read in USDC per ETH, and any pair works the same
 * way (ETH in cbBTC: "1 ETH = 0.035 cbBTC").
 */

export const SWAP_ORDER_KINDS = [
  /** Swapped now, at the quote the user accepted. */
  'market',
  /** Buy when the price falls to the trigger or below. */
  'limit-buy',
  /** Sell when the price rises to the trigger or above (a take profit). */
  'limit-sell',
  /** Sell when the price falls to the trigger or below. */
  'stop-loss',
] as const;
export type SwapOrderKind = (typeof SWAP_ORDER_KINDS)[number];
export type SwapTriggerKind = Exclude<SwapOrderKind, 'market'>;

export function isSwapTriggerKind(kind: SwapOrderKind): kind is SwapTriggerKind {
  return kind !== 'market';
}

/** Prices keep this many decimals: enough for a token worth a millionth of the other. */
const PRICE_PLACES = 18;
const BPS = 10_000n;
const ZERO = decimal('0');
/** The widest room between the trigger and the worst price: 10%, as the slippage of a swap. */
export const MAX_TRIGGER_ROOM_BPS = 1000;

/** Which side of the swap the price is about. */
export function pricedSide(kind: SwapTriggerKind): 'sell' | 'buy' {
  return kind === 'limit-buy' ? 'buy' : 'sell';
}

/** Whether a price seen now reaches the trigger: a limit sell from below, the others from above. */
export function triggerReached(kind: SwapTriggerKind, trigger: DecimalString, observed: DecimalString): boolean {
  const order = compareDecimals(observed, trigger);
  return kind === 'limit-sell' ? order >= 0 : order <= 0;
}

/**
 * The price of a swap that sells `sold` for `bought` (base units with their decimals); undefined
 * when the side divided by is zero.
 */
export function priceOfSwap(
  kind: SwapTriggerKind,
  sold: { readonly units: bigint; readonly decimals: number },
  bought: { readonly units: bigint; readonly decimals: number },
): DecimalString | undefined {
  const s = decimal(formatUnits(amount(sold.units, sold.decimals)));
  const b = decimal(formatUnits(amount(bought.units, bought.decimals)));
  return pricedSide(kind) === 'sell' ? divideDecimals(b, s, PRICE_PLACES) : divideDecimals(s, b, PRICE_PLACES);
}

/** The price from the USD value of each side (a reference market's mid, a dollar for a stablecoin). */
export function priceOfReferences(
  kind: SwapTriggerKind,
  sellUsd: DecimalString,
  buyUsd: DecimalString,
): DecimalString | undefined {
  return pricedSide(kind) === 'sell'
    ? divideDecimals(sellUsd, buyUsd, PRICE_PLACES)
    : divideDecimals(buyUsd, sellUsd, PRICE_PLACES);
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

/**
 * Base units of the bought token a swap of `sellUnits` gives at `price`. Rounded up for the worst
 * price (the mandate never accepts less than the user chose), down for what is expected.
 */
export function buyAtPrice(
  kind: SwapTriggerKind,
  sell: { readonly units: bigint; readonly decimals: number },
  buyDecimals: number,
  price: DecimalString,
  rounding: 'up' | 'down',
): bigint {
  const p = parseDecimal(price);
  // sell-priced: buy = sell × price; buy-priced: buy = sell ÷ price (both in whole units).
  const [numerator, denominator] =
    pricedSide(kind) === 'sell'
      ? [sell.units * p.units * 10n ** BigInt(buyDecimals), 10n ** BigInt(sell.decimals + p.scale)]
      : [sell.units * 10n ** BigInt(buyDecimals + p.scale), p.units * 10n ** BigInt(sell.decimals)];
  if (denominator <= 0n) return 0n;
  return rounding === 'up' ? ceilDiv(numerator, denominator) : numerator / denominator;
}

export type TriggerPricesProblem = 'not-positive' | 'worst-on-wrong-side' | 'too-far';

/**
 * The room between the trigger and the worst price in basis points (at least 1), or why the two do
 * not fit: the worst price of a sale is at or below its trigger, that of a purchase at or above,
 * at most 10% away.
 */
export function triggerRoomBps(
  kind: SwapTriggerKind,
  trigger: DecimalString,
  worst: DecimalString,
): { readonly bps: number } | { readonly problem: TriggerPricesProblem } {
  if (compareDecimals(trigger, ZERO) <= 0 || compareDecimals(worst, ZERO) <= 0) {
    return { problem: 'not-positive' };
  }
  const gap = pricedSide(kind) === 'sell' ? subtractDecimals(trigger, worst) : subtractDecimals(worst, trigger);
  if (gap.startsWith('-')) return { problem: 'worst-on-wrong-side' };
  const g = parseDecimal(gap);
  const t = parseDecimal(trigger);
  // gap / trigger in bps, rounded up: |t − w| × 10^t.scale × BPS / (t.units × 10^g.scale).
  const bps = ceilDiv(g.units * 10n ** BigInt(t.scale) * BPS, t.units * 10n ** BigInt(g.scale));
  if (bps > BigInt(MAX_TRIGGER_ROOM_BPS)) return { problem: 'too-far' };
  return { bps: Math.max(1, Number(bps)) };
}

/** What follows a token's price fast: a Hyperliquid perp (`ETH`), or the dollar for a stablecoin. */
export type SwapReference = { readonly kind: 'usd' } | { readonly kind: 'perp'; readonly coin: string };

const USD_SYMBOLS: ReadonlySet<string> = new Set(['USDC', 'USDT', 'USDT0', 'DAI']);
/** The perp of each curated token's price; the wrapped coins follow their coin. */
const PERP_OF: Readonly<Record<string, string>> = {
  ETH: 'ETH',
  WETH: 'ETH',
  WBTC: 'BTC',
  cbBTC: 'BTC',
  SOL: 'SOL',
  ARB: 'ARB',
  OP: 'OP',
  POL: 'POL',
  BNB: 'BNB',
  WBNB: 'BNB',
  AVAX: 'AVAX',
  WAVAX: 'AVAX',
  S: 'S',
  wS: 'S',
  HYPE: 'HYPE',
  WHYPE: 'HYPE',
  BERA: 'BERA',
  WBERA: 'BERA',
  JUP: 'JUP',
};

function referenceOfSymbol(symbol: string): SwapReference | undefined {
  if (USD_SYMBOLS.has(symbol)) return { kind: 'usd' };
  const coin = PERP_OF[symbol];
  return coin === undefined ? undefined : { kind: 'perp', coin };
}

/** EVM contracts compare without case; Solana mints are case-sensitive. */
function keyOf(asset: string): string {
  return asset.startsWith('eip155:') ? asset.toLowerCase() : asset;
}

/** Only the curated tokens: a symbol alone says nothing about a token the wallet happens to hold. */
const REFERENCES: ReadonlyMap<string, SwapReference> = new Map(
  SWAP_CHAINS.flatMap((c) =>
    c.tokens.flatMap((t) => {
      const reference = referenceOfSymbol(t.symbol);
      return reference === undefined ? [] : [[keyOf(t.asset), reference] as const];
    }),
  ),
);

/** The fast price of a token, when it is one of the curated tokens that has one. */
export function swapReference(asset: AssetId | string): SwapReference | undefined {
  return REFERENCES.get(keyOf(asset));
}
