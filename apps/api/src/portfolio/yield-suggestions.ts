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
  decimal,
  divideDecimals,
  multiplyDecimals,
  pricedAsDollar,
  roundDecimal,
  sameCoinPrice,
  sumDecimals,
  type DecimalString,
} from '@defigents/core';

/**
 * Where the coins held could earn (Fase 3, blocks 3d and 3e; ADR 0019 and 0020): pools of
 * well-known protocols that take a coin of the wallets, at three distances: the same coin on a
 * network where it is held, the same coin on another network (bridge first), another dollar
 * stablecoin (swap first). Information, not advice: the filters keep large pools (TVL), sane rates
 * and no impermanent loss, and leave out what the wallets already do. Pure.
 */
export interface YieldOffer {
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
}

interface Protocol {
  readonly name: string;
  readonly mechanism: EarnMechanism;
  /** The chain's own staking: listed whatever its TVL. */
  readonly native?: boolean;
}

/** Protocols suggested (DefiLlama slugs, checked on the 2026-12-02 reading); the others never are. */
export const KNOWN_PROTOCOLS: ReadonlyMap<string, Protocol> = new Map([
  ['lido', { name: 'Lido', mechanism: 'staking' }],
  ['rocket-pool', { name: 'Rocket Pool', mechanism: 'staking' }],
  ['coinbase-wrapped-staked-eth', { name: 'Coinbase cbETH', mechanism: 'staking' }],
  ['binance-staked-eth', { name: 'Binance staked ETH', mechanism: 'staking' }],
  ['ether.fi-stake', { name: 'ether.fi', mechanism: 'staking' }],
  ['stakewise-v3', { name: 'StakeWise', mechanism: 'staking' }],
  ['jito-liquid-staking', { name: 'Jito', mechanism: 'staking' }],
  ['marinade-liquid-staking', { name: 'Marinade', mechanism: 'staking' }],
  ['jupiter-staked-sol', { name: 'Jupiter staked SOL', mechanism: 'staking' }],
  ['binance-staked-sol', { name: 'Binance staked SOL', mechanism: 'staking' }],
  ['benqi-staked-avax', { name: 'BENQI staked AVAX', mechanism: 'staking' }],
  ['lista-liquid-staking', { name: 'Lista staked BNB', mechanism: 'staking' }],
  ['steem-power', { name: 'Steem Power (power up)', mechanism: 'staking', native: true }],
  ['hive-power', { name: 'Hive Power (power up)', mechanism: 'staking', native: true }],
  ['aave-v3', { name: 'Aave V3', mechanism: 'lending' }],
  ['compound-v3', { name: 'Compound V3', mechanism: 'lending' }],
  ['sparklend', { name: 'Spark', mechanism: 'lending' }],
  ['spark-savings', { name: 'Spark Savings', mechanism: 'lending' }],
  ['sky-lending', { name: 'Sky', mechanism: 'lending' }],
  ['morpho-blue', { name: 'Morpho', mechanism: 'lending' }],
  ['fluid-lending', { name: 'Fluid', mechanism: 'lending' }],
  ['kamino-lend', { name: 'Kamino', mechanism: 'lending' }],
  ['jupiter-lend', { name: 'Jupiter Lend', mechanism: 'lending' }],
  ['venus-core-pool', { name: 'Venus', mechanism: 'lending' }],
  ['justlend-v1', { name: 'JustLend', mechanism: 'lending' }],
  ['curve-dex', { name: 'Curve', mechanism: 'liquidity' }],
  ['uniswap-v3', { name: 'Uniswap V3', mechanism: 'liquidity' }],
  ['uniswap-v4', { name: 'Uniswap V4', mechanism: 'liquidity' }],
  ['fluid-dex', { name: 'Fluid DEX', mechanism: 'liquidity' }],
]);

/** Pools smaller than this are not suggested. */
export const MIN_SUGGESTED_TVL_USD = decimal('10000000');
/** Coins held for less than this are not worth a suggestion. */
export const MIN_HELD_USD = decimal('10');
/** Rates above this are usually short-lived incentives or a sign of risk. */
const MAX_APY = decimal('50');
/** Below this a pool is not worth the move (and the transaction fees). */
const MIN_APY = decimal('0.5');
/** Different protocols suggested per coin, mechanism and distance. */
const PER_GROUP = 2;

export interface SuggestionInput {
  readonly holdings: readonly AssetHolding[];
  /** The holdings grouped by coin, as on the home page. */
  readonly coins: readonly CoinHolding[];
  readonly offers: readonly YieldOffer[];
  readonly positions: readonly PositionView[];
  readonly chainNames: ReadonlyMap<string, string>;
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

/** Large enough, a sane positive rate, no impermanent loss, in the shape its mechanism needs. */
function acceptable(offer: YieldOffer, protocol: Protocol): boolean {
  if (offer.ilRisk) return false;
  if (compareDecimals(offer.apy, MIN_APY) < 0 || compareDecimals(offer.apy, MAX_APY) > 0) return false;
  if (!protocol.native && compareDecimals(offer.tvlUsd, MIN_SUGGESTED_TVL_USD) < 0) return false;
  if (protocol.mechanism === 'liquidity') return offer.underlying.length > 1;
  return protocol.native === true || offer.underlying.length === 1;
}

/** The token is the coin: listed symbol and a price within 5% of the coin's. */
function isTheCoin(held: HeldCoin, offer: YieldOffer, token: number): boolean {
  const price = offer.underlyingPrices[token] ?? null;
  const reference = held.coin.priceUsd;
  if (!held.listed || price === null || reference === null) return false;
  return (
    coinOfSymbol(offer.underlyingSymbols[token])?.key === held.coin.key && sameCoinPrice(price, decimal(reference))
  );
}

/** Another dollar stablecoin, in a pool DefiLlama marks as stablecoin. */
function isSimilar(held: HeldCoin, offer: YieldOffer, token: number): boolean {
  const price = offer.underlyingPrices[token] ?? null;
  const symbol = offer.underlyingSymbols[token] ?? null;
  if (!held.usdStable || !offer.stablecoin || price === null || symbol === null) return false;
  return coinOfSymbol(symbol)?.key !== held.coin.key && pricedAsDollar(price);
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
  const rate = divideDecimals(offer.apy, decimal('100'), 8) ?? decimal('0');
  const chainName = (chain: string): string => input.chainNames.get(chain) ?? chain;
  return {
    mechanism: protocol.mechanism,
    distance: match.distance,
    chainId: offer.chainId,
    chainName: chainName(offer.chainId),
    coinKey: held.coin.key,
    symbol: held.coin.symbol,
    heldAmount: decimal(amounts.amount),
    heldUsd,
    heldChainNames: held.chainsHeld.map(chainName),
    assetId: offer.underlying[match.token] ?? '',
    tokenSymbol: offer.underlyingSymbols[match.token] ?? null,
    protocol: offer.project,
    protocolName: protocol.name,
    poolSymbol: offer.symbol,
    apy: roundDecimal(offer.apy, 2),
    apyBase: offer.apyBase === null ? null : roundDecimal(offer.apyBase, 2),
    apyReward: offer.apyReward === null ? null : roundDecimal(offer.apyReward, 2),
    tvlUsd: roundDecimal(offer.tvlUsd, 0),
    yearlyUsd: roundDecimal(multiplyDecimals(heldUsd, rate), 2),
  };
}

function candidatesFor(held: HeldCoin, input: SuggestionInput): Candidate[] {
  return input.offers.flatMap((offer) => {
    const protocol = KNOWN_PROTOCOLS.get(offer.project);
    if (!protocol || !acceptable(offer, protocol)) return [];
    const match = matchOf(held, offer, protocol);
    if (!match) return [];
    const token = offer.underlying[match.token];
    const assets = token === undefined ? held.coin.assetIds : [...held.coin.assetIds, token];
    return alreadyUsed(input.positions, offer, assets) ? [] : [{ offer, protocol, match }];
  });
}

/** The best pools of distinct protocols for one coin, per mechanism and distance, highest rate first. */
/**
 * A bridge or a swap costs fees and adds risk: worth suggesting only where it pays more than the
 * best pool of the same mechanism on the networks where the coin already is.
 */
function worthTheMove(candidates: readonly Candidate[]): Candidate[] {
  const bestNearby = new Map<EarnMechanism, DecimalString>();
  for (const { protocol, match, offer } of candidates) {
    const best = bestNearby.get(protocol.mechanism);
    if (match.distance === 'same-network' && (best === undefined || compareDecimals(offer.apy, best) > 0)) {
      bestNearby.set(protocol.mechanism, offer.apy);
    }
  }
  return candidates.filter(({ protocol, match, offer }) => {
    const best = bestNearby.get(protocol.mechanism);
    return match.distance === 'same-network' || best === undefined || compareDecimals(offer.apy, best) > 0;
  });
}

function bestFor(held: HeldCoin, input: SuggestionInput): YieldSuggestion[] {
  const candidates = worthTheMove(candidatesFor(held, input)).toSorted((a, b) =>
    compareDecimals(b.offer.apy, a.offer.apy),
  );
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  const picked: YieldSuggestion[] = [];
  for (const candidate of candidates) {
    const group = `${candidate.protocol.mechanism}|${candidate.match.distance}`;
    const key = `${group}|${candidate.offer.project}`;
    const count = counts.get(group) ?? 0;
    if (count >= PER_GROUP || seen.has(key)) continue;
    seen.add(key);
    counts.set(group, count + 1);
    picked.push(suggestion(held, candidate, input));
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
  return heldCoins(input)
    .flatMap((held) => bestFor(held, input))
    .toSorted((a, b) => compareDecimals(decimal(b.yearlyUsd), decimal(a.yearlyUsd)));
}
