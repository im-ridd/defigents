import { compareDecimals, multiplyDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { ProtocolInfo } from './ports.ts';

/**
 * How far a protocol's yields can be trusted (ADR 0020, block 3e-2): a curated list of blue chips,
 * then rules on what DefiLlama knows (size, age, audits, hacks, TVL trend). Emerging protocols are
 * shown with their warnings; restricted (KYC) assets, recently hacked, tiny or unknown protocols
 * are left out. Pure; also meant for the Radar (Fase 5).
 */
export type YieldMechanism = 'staking' | 'lending' | 'liquidity';
export type ProtocolTier = 'blue-chip' | 'established' | 'emerging';

export interface CuratedProtocol {
  readonly name: string;
  readonly mechanism: YieldMechanism;
  /** The chain's own staking (Steem/Hive power up): not a DeFi protocol, no TVL needed. */
  readonly native?: boolean;
}

/** Blue chips (DefiLlama slugs, checked on the 2026-12-02 reading). */
export const BLUE_CHIP_PROTOCOLS: ReadonlyMap<string, CuratedProtocol> = new Map([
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
  ['cosmos-staking', { name: 'ATOM staking (validators)', mechanism: 'staking', native: true }],
  ['cro-staking', { name: 'CRO staking on Cronos POS (validators)', mechanism: 'staking', native: true }],
  ['solana-staking', { name: 'SOL staking (validators)', mechanism: 'staking', native: true }],
  ['tron-staking', { name: 'TRX staking (votes)', mechanism: 'staking', native: true }],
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

/** DefiLlama categories that pay a yield, and the Earn tab each belongs to; others are not suggested. */
const MECHANISM_BY_CATEGORY: Readonly<Record<string, YieldMechanism>> = {
  'Liquid Staking': 'staking',
  'Liquid Restaking': 'staking',
  Restaking: 'staking',
  // LBTC, SolvBTC and the like: BTC that earns staking yield (block 3g).
  'Restaked BTC': 'staking',
  'Staking Pool': 'staking',
  Lending: 'lending',
  CDP: 'lending',
  'Uncollateralized Lending': 'lending',
  'Onchain Capital Allocator': 'lending',
  'Risk Curators': 'lending',
  Dexs: 'liquidity',
  Yield: 'liquidity',
  'Yield Aggregator': 'liquidity',
  Farm: 'liquidity',
  'Basis Trading': 'liquidity',
  'Liquidity Manager': 'liquidity',
  'Leveraged Farming': 'liquidity',
  Derivatives: 'liquidity',
};

/** Real-world assets: mostly reserved to verified (KYC) investors, never suggested. */
const RESTRICTED_CATEGORIES = new Set(['RWA', 'RWA Lending']);

/** Below this the protocol is too small to suggest at all. */
const MIN_TVL_USD = decimal('10000000');
/** Established: at least this TVL, this age, an audit, no recent hack, no run on deposits. */
const ESTABLISHED_TVL_USD = decimal('100000000');
const ESTABLISHED_MONTHS = 12;
/** A TVL falling faster than this in a week is a warning (and never established). */
const TVL_DROP_PERCENT = decimal('-25');
/**
 * A hack this recent that cost at least this share of today's TVL (or an unknown amount) leaves the
 * protocol out; a smaller one, or an older one within the memory window, is a warning. Aave V3 lost
 * 0.006% of its TVL in March 2026: a warning, not an exclusion.
 */
const RECENT_HACK_MONTHS = 12;
const SERIOUS_HACK_SHARE = decimal('0.01');
const HACK_MEMORY_MONTHS = 36;

const MONTH_MS = 30.44 * 86_400_000;

export type RiskNote =
  | { readonly kind: 'young'; readonly months: number }
  | { readonly kind: 'no-audit' }
  | { readonly kind: 'small'; readonly tvlUsd: DecimalString }
  | { readonly kind: 'tvl-drop'; readonly percent: DecimalString }
  | { readonly kind: 'hack'; readonly at: Date; readonly lostUsd: DecimalString | null };

export type ExclusionReason = 'unknown' | 'unsupported-category' | 'restricted' | 'too-small' | 'recent-hack';

export interface ProtocolAssessment {
  readonly slug: string;
  readonly name: string;
  readonly mechanism: YieldMechanism;
  readonly tier: ProtocolTier;
  /** The chain's own staking: suggested whatever the size of its pool. */
  readonly native: boolean;
  readonly notes: readonly RiskNote[];
  /** Why the protocol is left out by default; null when it is shown. */
  readonly excluded: ExclusionReason | null;
}

const monthsBetween = (from: Date, to: Date): number => Math.floor((to.getTime() - from.getTime()) / MONTH_MS);

/** The hack cost a serious share of what the protocol holds today (unknown amounts count as serious). */
function serious(lostUsd: DecimalString | null, tvlUsd: DecimalString | null): boolean {
  if (lostUsd === null || tvlUsd === null) return true;
  return compareDecimals(lostUsd, multiplyDecimals(tvlUsd, SERIOUS_HACK_SHARE)) >= 0;
}

function hackNote(info: ProtocolInfo | undefined, now: Date): { note?: RiskNote; recent: boolean } {
  const hack = info?.lastHack;
  if (!hack) return { recent: false };
  const months = monthsBetween(hack.at, now);
  if (months >= HACK_MEMORY_MONTHS) return { recent: false };
  const recent = months < RECENT_HACK_MONTHS && serious(hack.lostUsd, info.tvlUsd);
  return { note: { kind: 'hack', at: hack.at, lostUsd: hack.lostUsd }, recent };
}

function ruleNotes(info: ProtocolInfo, tvl: DecimalString, now: Date): RiskNote[] {
  const notes: RiskNote[] = [];
  const months = info.listedAt === null ? undefined : monthsBetween(info.listedAt, now);
  if (months !== undefined && months < ESTABLISHED_MONTHS) notes.push({ kind: 'young', months });
  if (info.audits === null || info.audits < 1) notes.push({ kind: 'no-audit' });
  if (compareDecimals(tvl, ESTABLISHED_TVL_USD) < 0) notes.push({ kind: 'small', tvlUsd: tvl });
  if (info.tvlChange7d !== null && compareDecimals(info.tvlChange7d, TVL_DROP_PERCENT) < 0) {
    notes.push({ kind: 'tvl-drop', percent: info.tvlChange7d });
  }
  return notes;
}

function byRules(slug: string, info: ProtocolInfo | undefined, now: Date): ProtocolAssessment {
  const base = { slug, name: info?.name ?? slug, mechanism: 'liquidity' as const, tier: 'emerging' as const };
  const left = (excluded: ExclusionReason, notes: RiskNote[] = []): ProtocolAssessment => ({
    ...base,
    native: false,
    notes,
    excluded,
  });
  if (!info) return left('unknown');
  const mechanism = info.category === null ? undefined : MECHANISM_BY_CATEGORY[info.category];
  if (info.category !== null && RESTRICTED_CATEGORIES.has(info.category)) return left('restricted');
  if (mechanism === undefined) return left('unsupported-category');
  const tvl = info.tvlUsd ?? decimal('0');
  const hack = hackNote(info, now);
  const notes = [...ruleNotes(info, tvl, now), ...(hack.note ? [hack.note] : [])];
  let excluded: ExclusionReason | null = hack.recent ? 'recent-hack' : null;
  if (compareDecimals(tvl, MIN_TVL_USD) < 0) excluded = 'too-small';
  // Established: no warning of the rules (an old hack alone is only reported).
  const tier = notes.every((n) => n.kind === 'hack') ? 'established' : 'emerging';
  return { ...base, mechanism, tier, native: false, notes, excluded };
}

/** The tier, Earn tab and warnings of a protocol, or why it is left out. */
export function assessProtocol(slug: string, info: ProtocolInfo | undefined, now: Date): ProtocolAssessment {
  const curated = BLUE_CHIP_PROTOCOLS.get(slug);
  if (!curated) return byRules(slug, info, now);
  const hack = hackNote(info, now);
  return {
    slug,
    name: curated.name,
    mechanism: curated.mechanism,
    tier: 'blue-chip',
    native: curated.native === true,
    notes: hack.note ? [hack.note] : [],
    excluded: hack.recent ? 'recent-hack' : null,
  };
}
