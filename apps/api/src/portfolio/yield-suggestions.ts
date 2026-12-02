import type { AssetHolding, EarnMechanism, PositionView, YieldSuggestion } from '@defigents/api-contract';
import {
  compareDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  type DecimalString,
} from '@defigents/core';

/**
 * Where the coins held could earn (Fase 3, block 3d): pools of well-known protocols that take a
 * coin of the wallets, on the same network. Information, not advice: the filters keep large pools
 * (TVL), sane rates and no impermanent loss, and leave out what the wallets already do. Pure.
 */
export interface YieldOffer {
  readonly chainId: string;
  readonly project: string;
  readonly symbol: string;
  readonly underlying: readonly string[];
  readonly tvlUsd: DecimalString;
  readonly apy: DecimalString;
  readonly apyBase: DecimalString | null;
  readonly apyReward: DecimalString | null;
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
/** Different protocols suggested per coin and mechanism. */
const PER_COIN = 2;

export interface SuggestionInput {
  readonly holdings: readonly AssetHolding[];
  readonly offers: readonly YieldOffer[];
  readonly positions: readonly PositionView[];
  readonly chainNames: ReadonlyMap<string, string>;
}

const normalized = (name: string): string => name.toLowerCase().replaceAll(/[^a-z0-9]/g, '');

/** The pool takes this coin in the shape its mechanism needs: alone, or paired without impermanent loss. */
function fits(offer: YieldOffer, protocol: Protocol, assetId: string): boolean {
  if (offer.ilRisk || !offer.underlying.includes(assetId)) return false;
  if (compareDecimals(offer.apy, decimal('0')) <= 0 || compareDecimals(offer.apy, MAX_APY) > 0) return false;
  if (!protocol.native && compareDecimals(offer.tvlUsd, MIN_SUGGESTED_TVL_USD) < 0) return false;
  if (protocol.mechanism === 'liquidity') return offer.underlying.length > 1;
  return protocol.native === true || offer.underlying.length === 1;
}

/** Already earning there: a position of the protocol on the chain that holds this coin. */
function alreadyUsed(positions: readonly PositionView[], offer: YieldOffer, assetId: string): boolean {
  return positions.some(
    (p) =>
      p.chainId === offer.chainId &&
      normalized(p.protocol) === normalized(offer.project) &&
      p.lines.some((l) => l.assetId === assetId),
  );
}

function suggestion(holding: AssetHolding, offer: YieldOffer, protocol: Protocol, chainName: string): YieldSuggestion {
  const heldUsd = decimal(holding.valueUsd ?? '0');
  const rate = divideDecimals(offer.apy, decimal('100'), 8) ?? decimal('0');
  const yearlyUsd = roundDecimal(multiplyDecimals(heldUsd, rate), 2);
  return {
    mechanism: protocol.mechanism,
    chainId: offer.chainId,
    chainName,
    assetId: holding.assetId,
    symbol: holding.symbol,
    heldAmount: holding.amount,
    heldUsd,
    protocol: offer.project,
    protocolName: protocol.name,
    poolSymbol: offer.symbol,
    apy: roundDecimal(offer.apy, 2),
    apyBase: offer.apyBase === null ? null : roundDecimal(offer.apyBase, 2),
    apyReward: offer.apyReward === null ? null : roundDecimal(offer.apyReward, 2),
    tvlUsd: roundDecimal(offer.tvlUsd, 0),
    yearlyUsd,
  };
}

/** The best pools of distinct protocols for one coin, highest rate first. */
function bestFor(holding: AssetHolding, input: SuggestionInput): YieldSuggestion[] {
  const chainName = input.chainNames.get(holding.chainId) ?? holding.chainId;
  const candidates = input.offers
    .flatMap((offer) => {
      const protocol = KNOWN_PROTOCOLS.get(offer.project);
      if (offer.chainId !== holding.chainId || !protocol || !fits(offer, protocol, holding.assetId)) return [];
      return alreadyUsed(input.positions, offer, holding.assetId) ? [] : [{ offer, protocol }];
    })
    .toSorted((a, b) => compareDecimals(b.offer.apy, a.offer.apy));
  const picked = new Map<string, YieldSuggestion[]>();
  const seen = new Set<string>();
  for (const { offer, protocol } of candidates) {
    const list = picked.get(protocol.mechanism) ?? [];
    if (list.length >= PER_COIN || seen.has(`${protocol.mechanism}|${offer.project}`)) continue;
    seen.add(`${protocol.mechanism}|${offer.project}`);
    list.push(suggestion(holding, offer, protocol, chainName));
    picked.set(protocol.mechanism, list);
  }
  return [...picked.values()].flat();
}

/** Suggestions for every coin held, the largest yearly amounts first. */
export function suggestYields(input: SuggestionInput): YieldSuggestion[] {
  return input.holdings
    .filter((h) => !h.spam && h.valueUsd !== null && compareDecimals(decimal(h.valueUsd), MIN_HELD_USD) >= 0)
    .flatMap((h) => bestFor(h, input))
    .toSorted((a, b) => compareDecimals(decimal(b.yearlyUsd), decimal(a.yearlyUsd)));
}
