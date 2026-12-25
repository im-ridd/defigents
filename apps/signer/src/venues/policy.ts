import { notionalUnits, parseUnits } from './decimal.ts';

/**
 * What the signer allows on venues (ADR 0042), as pure functions: the signer's own copy of the
 * mandate check (it imports no workspace package, ADR 0041) plus the platform's caps. Reducing risk
 * is always allowed; anything that opens it needs an active mandate, fits the caps and waits while
 * the wallet is paused.
 */

/** One order as the policy reads it: the venue's market id, exact price and size (units of 10^-18). */
export interface OrderLine {
  market: string;
  side: 'buy' | 'sell';
  price: bigint;
  size: bigint;
  reduceOnly: boolean;
}

export interface MandateMarket {
  /** CAIP-19 of the market, for the app; the signer matches `venueRef`. */
  asset: string;
  /** The venue's own id of the market, as its actions write it (Hyperliquid: the asset index; Pacifica: the symbol). */
  venueRef: string;
  maxBuyPrice: string | null;
  minSellPrice: string | null;
}

/** A row of `trade_mandates`, as the signer reads it. */
export interface MandateRecord {
  id: string;
  tenantId: string;
  walletId: string;
  kind: 'orders';
  venue: string;
  network: string;
  markets: MandateMarket[];
  sides: string[];
  maxOrderNotional: string;
  maxTotalNotional: string;
  maxLeverage: number;
  crossMargin: boolean;
  reduceOnly: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Caps of the platform in the signer's configuration, in the venue's quote currency (USDC). */
export interface PlatformCaps {
  /** Units of 10^-18. */
  maxOrderNotional: bigint;
  /** Per wallet over the last 24 hours. */
  maxDailyNotional: bigint;
  /** Signatures that open risk, per wallet over the last minute. */
  maxOpeningPerMinute: number;
}

/** What the signer already signed: in the mandate, and for the wallet today and in the last minute. */
export interface SignedSoFar {
  /** Value signed in the mandate (orders), and base units it sold (swaps). */
  mandate: bigint;
  mandateSold: bigint;
  walletDay: bigint;
  walletMinute: number;
}

export interface VenueScope {
  tenantId: string;
  walletId: string;
  venue: string;
  network: string;
}

export type Verdict =
  | { kind: 'allowed'; opening: number; notional: bigint }
  | { kind: 'paused' }
  | { kind: 'mandate'; reasons: string[] }
  | { kind: 'limit'; reasons: string[] };

const units = (text: string | null): bigint | undefined => (text === null ? undefined : parseUnits(text));

/** Why a mandate cannot cover anything now, whatever the order. */
function mandateStateRefusals(mandate: MandateRecord | undefined, scope: VenueScope, now: Date): string[] {
  if (!mandate) return ['no-mandate'];
  const reasons: string[] = [];
  if (mandate.tenantId !== scope.tenantId || mandate.walletId !== scope.walletId) reasons.push('other-wallet');
  if (mandate.venue !== scope.venue || mandate.network !== scope.network) reasons.push('wrong-venue');
  if (mandate.revokedAt !== null) reasons.push('revoked');
  if (now.getTime() >= mandate.expiresAt.getTime()) reasons.push('expired');
  return reasons;
}

/** A buy may not pay more than the market's bound; a sell that opens risk needs a floor and keeps to it. */
function worsePrice(market: MandateMarket, line: OrderLine): boolean {
  if (line.side === 'buy') {
    const ceiling = units(market.maxBuyPrice);
    return ceiling !== undefined && line.price > ceiling;
  }
  const floor = units(market.minSellPrice);
  return floor === undefined || line.price < floor;
}

function lineRefusals(mandate: MandateRecord, line: OrderLine, notional: bigint): string[] {
  const reasons: string[] = [];
  const market = mandate.markets.find((m) => m.venueRef === line.market);
  if (!market) reasons.push('market');
  else if (worsePrice(market, line)) reasons.push('worse-price');
  if (!mandate.sides.includes(line.side)) reasons.push('side');
  if (mandate.reduceOnly) reasons.push('reduce-only');
  if (notional > (units(mandate.maxOrderNotional) ?? 0n)) reasons.push('order-too-large');
  return reasons;
}

const unique = (reasons: readonly string[]): string[] => [...new Set(reasons)];

function capRefusals(notionals: readonly bigint[], total: bigint, signed: SignedSoFar, caps: PlatformCaps): string[] {
  const reasons: string[] = [];
  if (notionals.some((n) => n > caps.maxOrderNotional)) reasons.push('order-cap');
  if (signed.walletDay + total > caps.maxDailyNotional) reasons.push('daily-cap');
  if (signed.walletMinute + 1 > caps.maxOpeningPerMinute) reasons.push('rate');
  return reasons;
}

/**
 * Whether the orders of one action may be signed. Value is limit price × size (rounded up), which
 * bounds what a buy pays; sells are held to the market's floor, so a low limit cannot sell at a loss.
 */
export function orderVerdict(
  lines: readonly OrderLine[],
  context: {
    scope: VenueScope;
    mandate: MandateRecord | undefined;
    signed: SignedSoFar;
    caps: PlatformCaps;
    paused: boolean;
    now: Date;
  },
): Verdict {
  const opening = lines.filter((line) => !line.reduceOnly);
  if (opening.length === 0) return { kind: 'allowed', opening: 0, notional: 0n };
  if (context.paused) return { kind: 'paused' };
  const { mandate } = context;
  const state = mandateStateRefusals(mandate, context.scope, context.now);
  if (!mandate || state.length > 0) return { kind: 'mandate', reasons: state };
  const notionals = opening.map((line) => notionalUnits(line.price, line.size));
  const total = notionals.reduce((sum, n) => sum + n, 0n);
  const reasons = opening.flatMap((line, i) => lineRefusals(mandate, line, notionals[i] ?? 0n));
  if (context.signed.mandate + total > (units(mandate.maxTotalNotional) ?? 0n)) reasons.push('total-exceeded');
  if (reasons.length > 0) return { kind: 'mandate', reasons: unique(reasons) };
  const caps = capRefusals(notionals, total, context.signed, context.caps);
  if (caps.length > 0) return { kind: 'limit', reasons: caps };
  return { kind: 'allowed', opening: opening.length, notional: total };
}

/** Whether a leverage change may be signed: inside a mandate for that market, never while paused. */
export function leverageVerdict(
  change: { market: string; leverage: number; cross: boolean },
  context: { scope: VenueScope; mandate: MandateRecord | undefined; paused: boolean; now: Date },
): Verdict {
  if (context.paused) return { kind: 'paused' };
  const { mandate } = context;
  const state = mandateStateRefusals(mandate, context.scope, context.now);
  if (!mandate || state.length > 0) return { kind: 'mandate', reasons: state };
  const reasons: string[] = [];
  if (!mandate.markets.some((m) => m.venueRef === change.market)) reasons.push('market');
  if (mandate.reduceOnly) reasons.push('reduce-only');
  if (change.leverage > mandate.maxLeverage) reasons.push('leverage');
  if (change.cross && !mandate.crossMargin) reasons.push('margin');
  return reasons.length > 0 ? { kind: 'mandate', reasons } : { kind: 'allowed', opening: 0, notional: 0n };
}
