import type { WalletRef } from '../vault/key-store.ts';
import type { PlatformCaps, SignedSoFar, Verdict } from '../venues/policy.ts';
import { coinDecimals } from './assets.ts';

/**
 * What the signer allows on swaps (ADR 0042, Agents 3-8), as pure functions. Every swap needs an
 * active swap mandate and fits the platform's caps in dollars, valued with the prices the worker
 * keeps (the API cannot write them); an approval needs the same mandate unless it takes one back.
 */

/** A swap row of `trade_mandates`, as the signer reads it. */
export interface SwapMandateRecord {
  id: string;
  tenantId: string;
  walletId: string;
  kind: 'swap';
  /** CAIP-2 of the chain. */
  chain: string;
  network: string;
  sellAsset: string;
  buyAsset: string;
  /** Base units: the most of `sellAsset` all its swaps may sell, and the least of `buyAsset` that much must give. */
  maxSell: bigint;
  minBuy: bigint;
  /** An exit the user set (stop, take profit): it passes while the wallet is paused. */
  exit: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
}

/** What a swap does, read from its transaction and named as the mandate names it. */
export interface SwapFacts {
  chain: string;
  sellAsset: string;
  buyAsset: string;
  amountIn: bigint;
  minOut: bigint;
}

/** The newest price of an asset and what the asset table says of it. */
export interface PriceRecord {
  /** USD per whole unit, a plain decimal of any scale. */
  usd: string;
  at: Date;
  decimals: number | null;
  spam: boolean | null;
}

export interface SwapContext {
  scope: WalletRef;
  mandate: SwapMandateRecord | undefined;
  /** What the mandate already sold, in base units of its sell asset. */
  sold: bigint;
  paused: boolean;
  now: Date;
}

/** A price older than this says too little about what a swap is worth today. */
export const PRICE_MAX_AGE_MS = 24 * 3_600_000;
const SCALE = 10n ** 18n;
const PLAIN = /^(\d+)(?:\.(\d+))?$/u;

/** amount × usd / 10^decimals in units of 10^-18 USD, rounded up; undefined without a usable price. */
export function assetValue(
  asset: string,
  amount: bigint,
  price: PriceRecord | undefined,
  now: Date,
): bigint | undefined {
  if (price === undefined || price.spam === true) return undefined;
  if (now.getTime() - price.at.getTime() > PRICE_MAX_AGE_MS) return undefined;
  const decimals = price.decimals ?? coinDecimals(asset);
  const match = PLAIN.exec(price.usd);
  if (decimals === undefined || !match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  const numerator = BigInt(whole + fraction) * amount * SCALE;
  if (numerator === 0n) return undefined;
  const denominator = 10n ** BigInt(decimals + fraction.length);
  const quotient = numerator / denominator;
  return numerator % denominator === 0n ? quotient : quotient + 1n;
}

/**
 * What a swap is worth in dollars (units of 10^-18): the larger of what it sells and the least it
 * buys, so that a worthless token on one side cannot hide a valuable one on the other. Undefined
 * when neither side has a usable price.
 */
export function swapValue(facts: SwapFacts, prices: ReadonlyMap<string, PriceRecord>, now: Date): bigint | undefined {
  const values = [
    assetValue(facts.sellAsset, facts.amountIn, prices.get(facts.sellAsset), now),
    assetValue(facts.buyAsset, facts.minOut, prices.get(facts.buyAsset), now),
  ].filter((v): v is bigint => v !== undefined);
  return values.length === 0 ? undefined : values.reduce((a, b) => (a > b ? a : b), 0n);
}

/** Why the mandate cannot cover anything on this chain now. */
function stateRefusals(mandate: SwapMandateRecord, scope: WalletRef, chain: string, now: Date): string[] {
  const reasons: string[] = [];
  if (mandate.tenantId !== scope.tenantId || mandate.walletId !== scope.walletId) reasons.push('other-wallet');
  if (mandate.chain !== chain || mandate.network !== 'mainnet') reasons.push('wrong-venue');
  if (mandate.revokedAt !== null) reasons.push('revoked');
  if (now.getTime() >= mandate.expiresAt.getTime()) reasons.push('expired');
  return reasons;
}

function capRefusals(value: bigint | undefined, signed: SignedSoFar, caps: PlatformCaps): string[] {
  if (value === undefined) return ['unpriced'];
  const reasons: string[] = [];
  if (value > caps.maxOrderNotional) reasons.push('order-cap');
  if (signed.walletDay + value > caps.maxDailyNotional) reasons.push('daily-cap');
  if (signed.walletMinute + 1 > caps.maxOpeningPerMinute) reasons.push('rate');
  return reasons;
}

/** Whether a swap may be signed: inside its mandate (assets, total sold, worst price) and the caps. */
export function swapVerdict(
  facts: SwapFacts,
  context: SwapContext & { signed: SignedSoFar; caps: PlatformCaps; value: bigint | undefined },
): Verdict {
  const { mandate } = context;
  if (context.paused && mandate?.exit !== true) return { kind: 'paused' };
  if (!mandate) return { kind: 'mandate', reasons: ['no-mandate'] };
  const reasons = stateRefusals(mandate, context.scope, facts.chain, context.now);
  if (facts.sellAsset !== mandate.sellAsset || facts.buyAsset !== mandate.buyAsset) reasons.push('market');
  if (context.sold + facts.amountIn > mandate.maxSell) reasons.push('total-exceeded');
  if (facts.minOut * mandate.maxSell < mandate.minBuy * facts.amountIn) reasons.push('worse-price');
  if (reasons.length > 0) return { kind: 'mandate', reasons };
  const caps = capRefusals(context.value, context.signed, context.caps);
  if (caps.length > 0) return { kind: 'limit', reasons: caps };
  return { kind: 'allowed', opening: 1, notional: context.value ?? 0n };
}

/**
 * Whether an approval may be signed. Taking an allowance back (zero) always may; any other amount
 * only for the mandate's sell token, and no more than the mandate may still sell.
 */
export function approvalVerdict(
  approval: { chain: string; asset: string; amount: bigint },
  context: SwapContext,
): Verdict {
  if (approval.amount === 0n) return { kind: 'allowed', opening: 0, notional: 0n };
  const { mandate } = context;
  if (context.paused && mandate?.exit !== true) return { kind: 'paused' };
  if (!mandate) return { kind: 'mandate', reasons: ['no-mandate'] };
  const reasons = stateRefusals(mandate, context.scope, approval.chain, context.now);
  if (approval.asset !== mandate.sellAsset) reasons.push('market');
  if (context.sold + approval.amount > mandate.maxSell) reasons.push('total-exceeded');
  return reasons.length > 0 ? { kind: 'mandate', reasons } : { kind: 'allowed', opening: 0, notional: 0n };
}
