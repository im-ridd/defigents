import type { EarnMechanism, ExplorePool, ProtocolChoice, ProtocolTier } from '@defigents/api-contract';
import {
  assessProtocol,
  compareDecimals,
  decimal,
  roundDecimal,
  type DecimalString,
  type ExclusionReason,
  type ProtocolInfo,
  type RiskNote,
} from '@defigents/core';
import { compactUsd, isExpertPool, warningsOf } from './protocol-warnings.ts';
import { rateNotes, steadyApy } from './rate-quality.ts';

/**
 * What the ideas for the coins held (yield-suggestions) and the Explore tab (yield-explore) share
 * (ADR 0020): the pools as read, the protocols assessed with the workspace's choices applied, the
 * filters every pool must pass, and the facts shown about a pool. Pure.
 */
export interface YieldOffer {
  /** The provider's id of the pool. */
  readonly poolId: string;
  readonly chainId: string;
  readonly project: string;
  readonly symbol: string;
  readonly underlying: readonly string[];
  /** Symbol (upper case) and USD price of each underlying token, same order; null when unknown. */
  readonly underlyingSymbols: readonly (string | null)[];
  readonly underlyingPrices: readonly (DecimalString | null)[];
  readonly tvlUsd: DecimalString;
  readonly apy: DecimalString;
  readonly apyBase: DecimalString | null;
  readonly apyReward: DecimalString | null;
  readonly stablecoin: boolean;
  readonly ilRisk: boolean;
  readonly poolMeta: string | null;
  /** Rate quality (block 3e-3): 30-day average, days of rates, the provider's outlier flag. */
  readonly apyMean30d: DecimalString | null;
  readonly apyDays: number | null;
  readonly outlier: boolean;
  readonly rewardSymbols: readonly string[];
  /** The pool's page on the provider's site. */
  readonly url: string | null;
  /** Where to deposit in the pool, on the protocol's own app (ADR 0036); null until known. */
  readonly depositUrl: string | null;
}

/** An incentive campaign as read (block 3h). */
export interface CampaignOffer {
  readonly id: string;
  readonly chainId: string;
  readonly name: string;
  readonly action: 'lend' | 'pool' | 'hold' | 'stake';
  /** The provider's protocol id (`morpho`, `aave`), not DefiLlama's slug. */
  readonly protocol: string | null;
  readonly protocolName: string | null;
  readonly depositSymbols: readonly string[];
  readonly depositPrices: readonly (DecimalString | null)[];
  readonly tvlUsd: DecimalString;
  readonly apr: DecimalString;
  readonly nativeApr: DecimalString | null;
  readonly rewardSymbols: readonly string[];
  readonly endsAt: Date | null;
  readonly url: string | null;
}

/** A protocol assessed, with the workspace's choice applied. */
export interface Protocol {
  readonly name: string;
  readonly mechanism: EarnMechanism;
  /** The chain's own staking: listed whatever its TVL. */
  readonly native: boolean;
  readonly tier: ProtocolTier;
  readonly trusted: boolean;
  readonly notes: readonly RiskNote[];
  /** The protocol's own site, https only. */
  readonly url: string | null;
}

/** Reasons to leave a protocol out that the workspace can override by trusting it. */
const TRUST_OVERRIDES = new Set<ExclusionReason>(['recent-hack', 'too-small']);

/** Pools smaller than this are not shown. */
export const MIN_SUGGESTED_TVL_USD = decimal('10000000');
/** Rates above this are usually short-lived incentives or a sign of risk. */
const MAX_APY = decimal('50');
/** Below this a pool is not worth the move (and the transaction fees). */
const MIN_APY = decimal('0.5');

/** The caution of a farm whose two tokens can drift apart. */
export const IMPERMANENT_LOSS =
  'Impermanent loss: if the two tokens move apart in price, you get back less than holding them would be worth';

/** Below the ideas' size (Explore can show it): a few large withdrawals move the rate a lot. */
const smallPool = (offer: YieldOffer, protocol: Protocol): boolean =>
  !protocol.native && compareDecimals(offer.tvlUsd, MIN_SUGGESTED_TVL_USD) < 0;

/** A link the page may open: a valid https URL, or nothing. */
export function httpsOnly(url: string | null | undefined): string | null {
  if (!url?.startsWith('https://') || !URL.canParse(url)) return null;
  return url;
}

export interface ProtocolContext {
  /** Facts about the protocols, by slug. */
  readonly protocols: ReadonlyMap<string, ProtocolInfo>;
  /** The workspace's choices, by protocol slug. */
  readonly preferences: ReadonlyMap<string, ProtocolChoice>;
  readonly now: Date;
}

/** Assessed protocols, hidden or left-out ones as undefined; each slug assessed once. */
export function protocolResolver(context: ProtocolContext): (slug: string) => Protocol | undefined {
  const cache = new Map<string, Protocol | undefined>();
  const resolve = (slug: string): Protocol | undefined => {
    const choice = context.preferences.get(slug);
    if (choice === 'hidden') return undefined;
    const trusted = choice === 'trusted';
    const assessed = assessProtocol(slug, context.protocols.get(slug), context.now);
    if (assessed.excluded !== null && !(trusted && TRUST_OVERRIDES.has(assessed.excluded))) return undefined;
    const { name, mechanism, native, tier, notes } = assessed;
    return { name, mechanism, native, tier, trusted, notes, url: httpsOnly(context.protocols.get(slug)?.url) };
  };
  return (slug) => {
    if (!cache.has(slug)) cache.set(slug, resolve(slug));
    return cache.get(slug);
  };
}

/** What a list accepts beyond the defaults: Explore can show smaller pools and farms with price risk. */
export interface OfferFilter {
  readonly minTvlUsd?: DecimalString | undefined;
  /** Farms whose two tokens can drift apart (impermanent loss): only in Explore (block 3g). */
  readonly priceRisk?: boolean | undefined;
}

/**
 * Large enough, a sane positive rate that is not an outlier, no impermanent loss unless asked for,
 * in the shape its mechanism needs. The bounds apply to the steady rate (block 3e-3).
 */
export function acceptable(offer: YieldOffer, protocol: Protocol, filter: OfferFilter = {}): boolean {
  if ((offer.ilRisk && filter.priceRisk !== true) || offer.outlier) return false;
  const rate = steadyApy(offer);
  if (compareDecimals(rate, MIN_APY) < 0 || compareDecimals(rate, MAX_APY) > 0) return false;
  const minTvl = filter.minTvlUsd ?? MIN_SUGGESTED_TVL_USD;
  if (!protocol.native && compareDecimals(offer.tvlUsd, minTvl) < 0) return false;
  if (protocol.mechanism === 'liquidity') return offer.underlying.length > 1;
  return protocol.native || offer.underlying.length === 1;
}

/** The pool's own flag (Sky's "Expert Mode") makes it emerging, unless the protocol is trusted. */
export function tierOf(offer: YieldOffer, protocol: Protocol): ProtocolTier {
  return isExpertPool(offer.poolMeta) && !protocol.trusted ? 'emerging' : protocol.tier;
}

/** What the page shows about a pool, through the token it takes (`token` is its index). */
export function poolFacts(offer: YieldOffer, protocol: Protocol, token: number, chainName: string): ExplorePool {
  const round = (value: DecimalString | null): DecimalString | null => (value === null ? null : roundDecimal(value, 2));
  return {
    poolId: offer.poolId,
    mechanism: protocol.mechanism,
    tier: tierOf(offer, protocol),
    trusted: protocol.trusted,
    // Trusted: the protocol's warnings are known and accepted; the pool's own flag still shows.
    warnings: [
      ...(offer.ilRisk ? [IMPERMANENT_LOSS] : []),
      ...(smallPool(offer, protocol) ? [`Small pool: ${compactUsd(offer.tvlUsd)} deposited`] : []),
      ...warningsOf(protocol.trusted ? [] : protocol.notes, offer.poolMeta),
    ],
    rateNotes: rateNotes(offer),
    chainId: offer.chainId,
    chainName,
    assetId: offer.underlying[token] ?? '',
    tokenSymbol: offer.underlyingSymbols[token] ?? null,
    poolTokens: offer.underlyingSymbols.flatMap((s) => (s === null ? [] : [s])),
    // Filled from the assets we know, once the list is chosen.
    logoUrl: null,
    protocol: offer.project,
    protocolName: protocol.name,
    poolSymbol: offer.symbol,
    apy: roundDecimal(offer.apy, 2),
    apyBase: round(offer.apyBase),
    apyReward: round(offer.apyReward),
    apyMean30d: round(offer.apyMean30d),
    rewardSymbols: [...offer.rewardSymbols],
    tvlUsd: roundDecimal(offer.tvlUsd, 0),
    poolUrl: httpsOnly(offer.url),
    protocolUrl: protocol.url,
    depositUrl: httpsOnly(offer.depositUrl),
  };
}

/** Highest steady rate first. */
export const bySteadyRate = (a: YieldOffer, b: YieldOffer): number => compareDecimals(steadyApy(b), steadyApy(a));
