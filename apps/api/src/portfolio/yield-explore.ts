import type { EarnMechanism, ExploreKind, ExplorePool, ExploreRisk, ProtocolTier } from '@defigents/api-contract';
import {
  coinOfSymbol,
  compareDecimals,
  inFamilyOf,
  pricedAsDollar,
  sameCoinPrice,
  type DecimalString,
} from '@defigents/core';
import {
  acceptable,
  bySteadyRate,
  poolFacts,
  protocolResolver,
  tierOf,
  type Protocol,
  type ProtocolContext,
  type YieldOffer,
} from './yield-offers.ts';

/**
 * The Explore tab of Earn (block 3e-4, ADR 0020): the best pools for a kind of coin, whether the
 * wallets hold it or not, with the same filters, risk tiers and workspace choices as the ideas for
 * the coins held. Pure.
 */
export interface ExploreInput extends ProtocolContext {
  readonly offers: readonly YieldOffer[];
  readonly chainNames: ReadonlyMap<string, string>;
  readonly kind: ExploreKind;
  /** Any token by symbol instead of the kind (block 3g). */
  readonly symbol?: string | undefined;
  readonly chainId?: string | undefined;
  /** Smallest pool shown; the ideas' 10 million when absent. */
  readonly minTvlUsd?: DecimalString | undefined;
  /** Also farms with impermanent loss (block 3g, Explore only). */
  readonly priceRisk?: boolean | undefined;
  readonly mechanism?: EarnMechanism | undefined;
  readonly risk: ExploreRisk;
  readonly limit: number;
}

export interface ExploreResult {
  readonly pools: ExplorePool[];
  readonly networks: { chainId: string; name: string }[];
}

/** Pools per protocol: the list shows a range of protocols, not twenty vaults of the same one. */
const PER_PROTOCOL = 2;

const TIERS_ACCEPTED: Readonly<Record<ExploreRisk, readonly ProtocolTier[]>> = {
  'blue-chip': ['blue-chip'],
  established: ['blue-chip', 'established'],
  all: ['blue-chip', 'established', 'emerging'],
};

interface Candidate {
  readonly offer: YieldOffer;
  readonly protocol: Protocol;
  readonly token: number;
}

/** The median of the prices of the tokens whose symbol matches, as the pools see them. */
function medianPrice(offers: readonly YieldOffer[], named: (symbol: string) => boolean): DecimalString | undefined {
  const prices = offers
    .flatMap((offer) =>
      offer.underlyingSymbols.flatMap((symbol, i) => {
        const price = offer.underlyingPrices[i] ?? null;
        return symbol !== null && named(symbol) && price !== null ? [price] : [];
      }),
    )
    .toSorted(compareDecimals);
  return prices[Math.floor(prices.length / 2)];
}

/**
 * The coin's price as the pools see it: the median price of the tokens named like it. No holding
 * is needed, and it is read with the pools, so the two never drift apart.
 */
export function referencePrice(offers: readonly YieldOffer[], key: string): DecimalString | undefined {
  return medianPrice(offers, (symbol) => coinOfSymbol(symbol)?.key === key);
}

/** Whether a token of a pool is what the tab asks for, by its symbol and price. */
type Target = (symbol: string, price: DecimalString, offer: YieldOffer) => boolean;

/**
 * What the tab looks for: dollar stablecoins; a coin with its official tokens and its family
 * (LBTC for BTC, wstETH for ETH; block 3g); or any token by symbol, near the price most pools give
 * it (a lookalike with the same symbol is priced apart).
 */
function targetOf(input: ExploreInput): Target | undefined {
  if (input.symbol !== undefined) {
    const wanted = input.symbol.toUpperCase();
    const reference = medianPrice(input.offers, (symbol) => symbol === wanted);
    return reference === undefined
      ? undefined
      : (symbol, price) => symbol === wanted && sameCoinPrice(price, reference);
  }
  const kind = input.kind;
  if (kind === 'stablecoins') return (_symbol, price, offer) => offer.stablecoin && pricedAsDollar(price);
  const reference = referencePrice(input.offers, kind);
  if (reference === undefined) return undefined;
  return (symbol, price) =>
    (coinOfSymbol(symbol)?.key === kind && sameCoinPrice(price, reference)) ||
    inFamilyOf(kind, symbol, price, reference);
}

/** The token of the pool the tab looks for, or -1. */
function tokenOf(offer: YieldOffer, target: Target): number {
  return offer.underlying.findIndex((_, i) => {
    const price = offer.underlyingPrices[i] ?? null;
    const symbol = offer.underlyingSymbols[i] ?? null;
    return price !== null && symbol !== null && target(symbol, price, offer);
  });
}

function candidates(input: ExploreInput): Candidate[] {
  const target = targetOf(input);
  if (target === undefined) return [];
  const resolve = protocolResolver(input);
  const filter = { minTvlUsd: input.minTvlUsd, priceRisk: input.priceRisk };
  return input.offers.flatMap((offer) => {
    const protocol = resolve(offer.project);
    if (!protocol || !acceptable(offer, protocol, filter)) return [];
    const token = tokenOf(offer, target);
    return token < 0 ? [] : [{ offer, protocol, token }];
  });
}

/** The filters of the tab: network, mechanism and the risk accepted. */
function wanted(input: ExploreInput, { offer, protocol }: Candidate): boolean {
  if (input.chainId !== undefined && offer.chainId !== input.chainId) return false;
  if (input.mechanism !== undefined && protocol.mechanism !== input.mechanism) return false;
  return TIERS_ACCEPTED[input.risk].includes(tierOf(offer, protocol));
}

/** The best pools of the kind, highest steady rate first, at most two per protocol. */
export function explorePools(input: ExploreInput): ExploreResult {
  const all = candidates(input);
  const chainName = (chainId: string): string => input.chainNames.get(chainId) ?? chainId;
  const networks = [...new Set(all.map((c) => c.offer.chainId))]
    .map((chainId) => ({ chainId, name: chainName(chainId) }))
    .toSorted((a, b) => a.name.localeCompare(b.name, 'en'));
  const perProtocol = new Map<string, number>();
  const picked: Candidate[] = [];
  for (const candidate of all.filter((c) => wanted(input, c)).toSorted((a, b) => bySteadyRate(a.offer, b.offer))) {
    if (picked.length >= input.limit) break;
    const count = perProtocol.get(candidate.offer.project) ?? 0;
    if (count >= PER_PROTOCOL) continue;
    perProtocol.set(candidate.offer.project, count + 1);
    picked.push(candidate);
  }
  return {
    pools: picked.map(({ offer, protocol, token }) => poolFacts(offer, protocol, token, chainName(offer.chainId))),
    networks,
  };
}
