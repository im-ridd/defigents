import type {
  AssetHolding,
  CoinHolding,
  EarnMechanism,
  PositionView,
  SuggestionDistance,
  YieldSuggestion,
} from '@defigents/api-contract';
import {
  COINS,
  coinOfSymbol,
  compareDecimals,
  inFamilyOf,
  decimal,
  divideDecimals,
  multiplyDecimals,
  pricedAsDollar,
  roundDecimal,
  sameCoinPrice,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';
import { steadyApy } from './rate-quality.ts';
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
 * Where the coins held could earn (Fase 3, blocks 3d and 3e; ADR 0019 and 0020): pools of
 * well-known protocols that take a coin of the wallets, at three distances: the same coin on a
 * network where it is held, the same coin on another network (bridge first), another dollar
 * stablecoin (swap first). Information, not advice: the filters keep large pools (TVL), sane rates
 * and no impermanent loss, and leave out what the wallets already do. Protocols come with their
 * risk tier (block 3e-2): blue chips, established, emerging with warnings; the workspace can trust
 * or hide each one. Rates are judged on the lower of today's and the 30-day average, outliers are
 * left out, and jumps, young pools and reward-heavy rates are written next to the idea (block
 * 3e-3). Pure.
 */
/** Coins held for less than this are not worth a suggestion. */
export const MIN_HELD_USD = decimal('10');
/** Different protocols suggested per coin, mechanism and distance: safer ones, then emerging ones. */
const PER_GROUP = 2;
const EMERGING_PER_GROUP = 1;

export interface SuggestionInput extends ProtocolContext {
  readonly holdings: readonly AssetHolding[];
  /** The holdings grouped by coin, as on the home page. */
  readonly coins: readonly CoinHolding[];
  readonly offers: readonly YieldOffer[];
  readonly positions: readonly PositionView[];
  readonly chainNames: ReadonlyMap<string, string>;
}

/** The input with each protocol assessed once. */
interface Context {
  readonly input: SuggestionInput;
  readonly protocol: (slug: string) => Protocol | undefined;
}

/** A coin held, with its tokens and where they are. */
interface HeldCoin {
  readonly coin: CoinHolding;
  readonly members: readonly AssetHolding[];
  /** Networks holding enough of the coin to use it there; elsewhere it has to be bridged first. */
  readonly chainsHeld: readonly string[];
  /** A listed coin (`ethereum`, `usd-coin`…): only these are recognised by symbol. */
  readonly listed: boolean;
  readonly usdStable: boolean;
}

/** How the pool takes the coin: which of its tokens, and from how far. */
interface Match {
  readonly token: number;
  readonly distance: SuggestionDistance;
}

const normalized = (name: string): string => name.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

/** The token is the coin: listed symbol and a price within 5% of the coin's. */
function isTheCoin(held: HeldCoin, offer: YieldOffer, token: number): boolean {
  const price = offer.underlyingPrices[token] ?? null;
  const reference = held.coin.priceUsd;
  if (!held.listed || price === null || reference === null) return false;
  return (
    coinOfSymbol(offer.underlyingSymbols[token])?.key === held.coin.key && sameCoinPrice(price, decimal(reference))
  );
}

/**
 * A similar coin: another dollar stablecoin in a pool DefiLlama marks as stablecoin, or a token of
 * the coin's family (LBTC for BTC, wstETH for ETH; block 3g). Both need a swap first.
 */
function isSimilar(held: HeldCoin, offer: YieldOffer, token: number): boolean {
  const price = offer.underlyingPrices[token] ?? null;
  const symbol = offer.underlyingSymbols[token] ?? null;
  if (price === null || symbol === null) return false;
  if (held.usdStable) return offer.stablecoin && coinOfSymbol(symbol)?.key !== held.coin.key && pricedAsDollar(price);
  const reference = held.coin.priceUsd;
  return held.listed && reference !== null && inFamilyOf(held.coin.key, symbol, price, decimal(reference));
}

function sameCoin(held: HeldCoin, offer: YieldOffer): Match | undefined {
  const exact = offer.underlying.findIndex((asset) => held.coin.assetIds.includes(asset));
  const token = exact >= 0 ? exact : offer.underlying.findIndex((_, i) => isTheCoin(held, offer, i));
  if (token < 0) return undefined;
  return { token, distance: held.chainsHeld.includes(offer.chainId) ? 'same-network' : 'other-network' };
}

function matchOf(held: HeldCoin, offer: YieldOffer, protocol: Protocol): Match | undefined {
  const same = sameCoin(held, offer);
  if (same || protocol.mechanism === 'liquidity') return same;
  const token = offer.underlying.findIndex((_, i) => isSimilar(held, offer, i));
  return token < 0 ? undefined : { token, distance: 'similar-coin' };
}

/** Already earning there: a position of the protocol on the chain with this coin or the pool's token. */
function alreadyUsed(positions: readonly PositionView[], offer: YieldOffer, assets: readonly string[]): boolean {
  return positions.some(
    (p) =>
      p.chainId === offer.chainId &&
      normalized(p.protocol) === normalized(offer.project) &&
      p.lines.some((l) => assets.includes(l.assetId)),
  );
}

/** What the suggestion is measured on: the coin on the pool's network, or all of it from afar. */
function heldFor(held: HeldCoin, offer: YieldOffer, distance: SuggestionDistance): { amount: string; usd: string } {
  if (distance !== 'same-network') return { amount: held.coin.amount, usd: held.coin.valueUsd ?? '0' };
  const local = held.members.filter((m) => m.chainId === offer.chainId);
  return {
    amount: sumDecimals(local.map((m) => decimal(m.amount))),
    usd: sumDecimals(local.map((m) => decimal(m.valueUsd ?? '0'))),
  };
}

interface Candidate {
  readonly offer: YieldOffer;
  readonly protocol: Protocol;
  readonly match: Match;
}

function suggestion(held: HeldCoin, candidate: Candidate, input: SuggestionInput): YieldSuggestion {
  const { offer, protocol, match } = candidate;
  const amounts = heldFor(held, offer, match.distance);
  const heldUsd = decimal(amounts.usd);
  const rate = divideDecimals(steadyApy(offer), decimal('100'), 8) ?? decimal('0');
  const chainName = (chain: string): string => input.chainNames.get(chain) ?? chain;
  return {
    ...poolFacts(offer, protocol, match.token, chainName(offer.chainId)),
    distance: match.distance,
    coinKey: held.coin.key,
    symbol: held.coin.symbol,
    heldAmount: decimal(amounts.amount),
    heldUsd,
    heldChainNames: held.chainsHeld.map(chainName),
    yearlyUsd: roundDecimal(multiplyDecimals(heldUsd, rate), 2),
  };
}

function candidatesFor(held: HeldCoin, ctx: Context): Candidate[] {
  const { input } = ctx;
  return input.offers.flatMap((offer) => {
    const protocol = ctx.protocol(offer.project);
    if (!protocol || !acceptable(offer, protocol)) return [];
    const match = matchOf(held, offer, protocol);
    if (!match) return [];
    const token = offer.underlying[match.token];
    const assets = token === undefined ? held.coin.assetIds : [...held.coin.assetIds, token];
    return alreadyUsed(input.positions, offer, assets) ? [] : [{ offer, protocol, match }];
  });
}

/**
 * A bridge or a swap costs fees and adds risk: worth suggesting only where it pays more than the
 * best pool of the same mechanism on the networks where the coin already is.
 */
function worthTheMove(candidates: readonly Candidate[]): Candidate[] {
  const bestNearby = new Map<EarnMechanism, DecimalString>();
  for (const { protocol, match, offer } of candidates) {
    const best = bestNearby.get(protocol.mechanism);
    const rate = steadyApy(offer);
    if (match.distance === 'same-network' && (best === undefined || compareDecimals(rate, best) > 0)) {
      bestNearby.set(protocol.mechanism, rate);
    }
  }
  return candidates.filter(({ protocol, match, offer }) => {
    const best = bestNearby.get(protocol.mechanism);
    return match.distance === 'same-network' || best === undefined || compareDecimals(steadyApy(offer), best) > 0;
  });
}

/**
 * The best pools of distinct protocols for one coin, per mechanism and distance, highest steady
 * rate first: two of safer protocols and one emerging, so high rates never crowd out the blue chips.
 */
function bestFor(held: HeldCoin, ctx: Context): YieldSuggestion[] {
  const candidates = worthTheMove(candidatesFor(held, ctx)).toSorted((a, b) => bySteadyRate(a.offer, b.offer));
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const picked: YieldSuggestion[] = [];
  for (const candidate of candidates) {
    const place = `${candidate.protocol.mechanism}|${candidate.match.distance}`;
    const emerging = tierOf(candidate.offer, candidate.protocol) === 'emerging';
    const group = `${place}|${String(emerging)}`;
    const key = `${place}|${candidate.offer.project}`;
    const count = counts.get(group) ?? 0;
    if (count >= (emerging ? EMERGING_PER_GROUP : PER_GROUP) || seen.has(key)) continue;
    seen.add(key);
    counts.set(group, count + 1);
    picked.push(suggestion(held, candidate, ctx.input));
  }
  return picked;
}

/** Networks with at least MIN_HELD_USD of the coin; all of them when it is spread thinner. */
function chainsHolding(coin: CoinHolding, members: readonly AssetHolding[]): string[] {
  const enough = coin.chainIds.filter((chain) => {
    const local = members.filter((m) => m.chainId === chain).map((m) => decimal(m.valueUsd ?? '0'));
    return compareDecimals(sumDecimals(local), MIN_HELD_USD) >= 0;
  });
  return enough.length > 0 ? enough : [...coin.chainIds];
}

function heldCoins(input: SuggestionInput): HeldCoin[] {
  return input.coins
    .filter((c) => !c.spam && c.valueUsd !== null && compareDecimals(decimal(c.valueUsd), MIN_HELD_USD) >= 0)
    .map((coin) => {
      const listed = COINS.find((c) => c.key === coin.key);
      const members = input.holdings.filter((h) => !h.spam && coin.assetIds.includes(h.assetId));
      return {
        coin,
        members,
        chainsHeld: chainsHolding(coin, members),
        listed: listed !== undefined,
        usdStable: listed?.usdStable === true,
      };
    });
}

/** Suggestions for every coin held, the largest yearly amounts first. */
export function suggestYields(input: SuggestionInput): YieldSuggestion[] {
  const ctx: Context = { input, protocol: protocolResolver(input) };
  return heldCoins(input)
    .flatMap((held) => bestFor(held, ctx))
    .toSorted((a, b) => compareDecimals(decimal(b.yearlyUsd), decimal(a.yearlyUsd)));
}
