import type { EarnMechanism, EarnSource, PositionView, YieldSuggestion } from '@defigents/api-contract';

/**
 * How the Earn page splits what earns: by mechanism (Fase 3, block 3d), which are filters of one
 * Positions tab since the reorder of 2026-12-23, and inside each one group per ecosystem.
 */
export interface MechanismTab {
  readonly mechanism: EarnMechanism;
  readonly label: string;
  readonly blurb: string;
  /** Colour of the mechanism's dot, the same wherever it shows. */
  readonly accent: string;
}

export const MECHANISM_TABS: readonly MechanismTab[] = [
  {
    mechanism: 'staking',
    label: 'Staking',
    blurb: 'Coins locked to secure a network: Steem/Hive Power, liquid staking.',
    accent: 'bg-violet-400',
  },
  {
    mechanism: 'delegation',
    label: 'Delegations',
    blurb: 'Power lent to an account that pays you for it, with the yearly return it gives.',
    accent: 'bg-sky-400',
  },
  {
    mechanism: 'lending',
    label: 'Lending',
    blurb: 'Deposits and loans on lending protocols, savings interest.',
    accent: 'bg-amber-400',
  },
  {
    mechanism: 'liquidity',
    label: 'Liquidity & farming',
    blurb: 'Liquidity pools and farms, with their rewards.',
    accent: 'bg-pink-400',
  },
];

export const mechanismTab = (mechanism: EarnMechanism): MechanismTab | undefined =>
  MECHANISM_TABS.find((t) => t.mechanism === mechanism);

export type EarnTab = 'overview' | 'positions' | 'ideas' | 'airdrops';
export type PositionFilter = 'all' | EarnMechanism;

export const EARN_TABS: readonly { value: EarnTab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'positions', label: 'Positions' },
  { value: 'ideas', label: 'Ideas' },
  { value: 'airdrops', label: 'Airdrops' },
];

/** Where in Earn an address leads. */
export interface EarnPlace {
  readonly tab: EarnTab;
  /** What the Positions tab shows. */
  readonly filter: PositionFilter;
}

const mechanismIn = (value: string | null): EarnMechanism | undefined =>
  MECHANISM_TABS.find((t) => t.mechanism === value)?.mechanism;

/**
 * Reads `/earn?tab=positions&type=lending`. The addresses of before the reorder keep working: each
 * mechanism was a tab (`?tab=lending`), Explore too.
 */
export function earnPlace(query: Pick<URLSearchParams, 'get'>): EarnPlace {
  const tab = query.get('tab');
  const former = mechanismIn(tab);
  if (former !== undefined) return { tab: 'positions', filter: former };
  if (tab === 'explore') return { tab: 'ideas', filter: 'all' };
  return {
    tab: EARN_TABS.find((t) => t.value === tab)?.value ?? 'overview',
    filter: mechanismIn(query.get('type')) ?? 'all',
  };
}

/** Writes a place in the query of the address, whose other parameters stay. */
export function earnQuery(search: string, { tab, filter }: EarnPlace): string {
  const query = new URLSearchParams(search);
  query.set('tab', tab);
  if (filter === 'all') query.delete('type');
  else query.set('type', filter);
  return query.toString();
}

/** Positions kinds shown under each mechanism (delegations come from the entries of staking positions). */
const KINDS: Readonly<Record<EarnMechanism, readonly string[]>> = {
  staking: ['staking'],
  delegation: [],
  lending: ['lending'],
  liquidity: ['liquidity'],
};

const ECOSYSTEMS: readonly { prefix: string; label: string }[] = [
  { prefix: 'eip155:', label: 'EVM' },
  { prefix: 'solana:', label: 'Solana' },
  { prefix: 'steem:', label: 'Steem & Hive' },
  { prefix: 'hive:', label: 'Steem & Hive' },
  { prefix: 'bip122:', label: 'Bitcoin' },
  { prefix: 'tron:', label: 'Tron' },
  { prefix: 'ton:', label: 'TON' },
];

export function ecosystemOf(chainId: string): string {
  return ECOSYSTEMS.find((e) => chainId.startsWith(e.prefix))?.label ?? 'Other';
}

/** Items grouped by ecosystem, groups in a fixed order (EVM, Solana, Steem & Hive, …). */
export function byEcosystem<T extends { chainId: string }>(items: readonly T[]): { ecosystem: string; items: T[] }[] {
  const order = [...new Set([...ECOSYSTEMS.map((e) => e.label), 'Other'])];
  const groups = Map.groupBy(items, (i) => ecosystemOf(i.chainId));
  return order.flatMap((ecosystem) => {
    const group = groups.get(ecosystem);
    return group ? [{ ecosystem, items: group }] : [];
  });
}

export function positionsOf(mechanism: EarnMechanism, positions: readonly PositionView[]): PositionView[] {
  return positions.filter((p) => KINDS[mechanism].includes(p.kind));
}

export function sourcesOf(mechanism: EarnMechanism, sources: readonly EarnSource[]): EarnSource[] {
  return sources.filter((s) => s.mechanism === mechanism);
}

/** Positions worth less than this (every line priced) are crumbs: hidden unless asked for. */
export const SMALL_POSITION_USD = 0.1;

export function isSmall(position: PositionView): boolean {
  const values = position.lines.map((l) => l.valueUsd);
  if (values.some((v) => v === null)) return false;
  return values.reduce((sum, v) => sum + Math.abs(Number(v)), 0) < SMALL_POSITION_USD;
}

/** One delegation of power to an account, from the entries of a staking position. */
export interface Delegation {
  readonly key: string;
  readonly walletLabel: string;
  readonly chainId: string;
  readonly chainName: string;
  readonly account: string;
  readonly amount: string;
  readonly symbol: string | null;
  readonly valueUsd: string | null;
  readonly apr: string | null;
  /** What the account paid in the period (all wallets), when it pays. */
  readonly earned: EarnSource | undefined;
}

export function delegationsOf(positions: readonly PositionView[], sources: readonly EarnSource[]): Delegation[] {
  return positions
    .filter((p) => p.lines.some((l) => l.role === 'delegated-out'))
    .flatMap((p) =>
      p.entries.map((e) => ({
        key: `${p.walletId}|${p.chainId}|${e.name}`,
        walletLabel: p.walletLabel,
        chainId: p.chainId,
        chainName: p.chainName,
        account: e.name,
        amount: e.amount,
        symbol: e.symbol,
        valueUsd: e.valueUsd,
        apr: e.apr,
        earned: sources.find(
          (s) => s.mechanism === 'delegation' && s.chainId === p.chainId && s.counterparty === e.name,
        ),
      })),
    )
    .toSorted((a, b) => Number(b.valueUsd ?? '0') - Number(a.valueUsd ?? '0'));
}

/** How many positions, or accounts delegated to, a mechanism has at work. */
export function workingCount(mechanism: EarnMechanism, positions: readonly PositionView[]): number {
  return mechanism === 'delegation' ? delegationsOf(positions, []).length : positionsOf(mechanism, positions).length;
}

/** The ideas for one coin held. */
export interface IdeaGroup {
  readonly coinKey: string;
  readonly symbol: string | null;
  readonly ideas: readonly YieldSuggestion[];
}

/**
 * Ideas grouped by the coin held, in the order they come (the API sends the largest yearly amounts
 * first, so the coin with the best idea leads).
 */
export function ideasByCoin(ideas: readonly YieldSuggestion[]): IdeaGroup[] {
  return [...Map.groupBy(ideas, (i) => i.coinKey)].map(([coinKey, group]) => ({
    coinKey,
    symbol: group[0]?.symbol ?? null,
    ideas: group,
  }));
}

/** The first `count` items, or all of them when asked to. */
export function firstOf<T>(items: readonly T[], count: number, all: boolean): { shown: readonly T[]; hidden: number } {
  if (all || items.length <= count) return { shown: items, hidden: 0 };
  return { shown: items.slice(0, count), hidden: items.length - count };
}

/** The highest rate of today among the ideas ("up to 12% APR"); "0" when there are none. */
export function bestApy(ideas: readonly YieldSuggestion[]): string {
  return ideas.reduce((best, s) => (Number(s.apy) > Number(best) ? s.apy : best), '0');
}

/** Coins held for less than this are left out of the best rate: 40% on $5 is not an idea. */
const MIN_HELD_USD = 100;

/** The rate an idea is ranked on: today's, but no higher than its 30-day average (a spike does not count). */
const steadyRate = (s: YieldSuggestion): number => Math.min(Number(s.apy), Number(s.apyMean30d ?? s.apy));

/**
 * The idea with the highest steady rate among the coins held for at least $100, on protocols that
 * are not emerging unless trusted; when none qualifies, the highest among all the ideas.
 */
export function bestRateIdea(ideas: readonly YieldSuggestion[]): YieldSuggestion | undefined {
  const sound = ideas.filter((s) => Number(s.heldUsd) >= MIN_HELD_USD && (s.tier !== 'emerging' || s.trusted));
  const pool = sound.length > 0 ? sound : ideas;
  return pool.toSorted((a, b) => steadyRate(b) - steadyRate(a) || Number(b.yearlyUsd) - Number(a.yearlyUsd))[0];
}

/** One idea per pool: the same pool suggested for two coins (USDC and USDT into USDS) shows once. */
export function distinctPools(ideas: readonly YieldSuggestion[]): YieldSuggestion[] {
  const seen = new Set<string>();
  return ideas.filter((i) => {
    if (seen.has(i.poolId)) return false;
    seen.add(i.poolId);
    return true;
  });
}
