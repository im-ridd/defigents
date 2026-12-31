import type { PositionRoleView, PositionView } from '@defigents/api-contract';
import { isSmall } from './earn-view.ts';
import { formatAmount } from './format.ts';

/** How the page words a position: the names of its lines, its rate, what it holds, what it has to claim. */

const ROLE_LABEL: Readonly<Record<PositionRoleView, string>> = {
  staked: 'Staked',
  'delegated-out': 'Delegated to others',
  'delegated-in': 'Received from others',
  unclaimed: 'Rewards to claim',
  unstaking: 'Unstaking',
  supplied: 'Supplied',
  borrowed: 'Borrowed',
};

/** How a chain's own staking speaks: Steem/Hive Power, Cosmos validators, THORChain nodes. */
export interface Wording {
  readonly staked: string;
  readonly next: string;
  /** What the counterparties are, singular and plural; `@` before account names. */
  readonly entries: readonly [string, string];
  readonly at: string;
  readonly yieldLabel: string;
  readonly note: string | null;
}

const LOAN_YIELD = 'Yearly return after the loan';
const LOAN_NOTE =
  'What the deposits earn minus what the loan costs, on what is yours after the debt. The yield a token carries by itself (staked SOL or ETH, JLP) may not be counted.';

const DEFAULT_WORDING: Wording = {
  staked: 'Staked',
  next: 'Next change',
  entries: ['account', 'accounts'],
  at: '',
  yieldLabel: 'Yearly return',
  note: null,
};
/** Steem/Hive Power: its rate is the chain's base yield, without curation or paid delegations. */
const POWER_WORDING: Wording = {
  staked: 'Own',
  next: 'Power down',
  entries: ['account', 'accounts'],
  at: '@',
  yieldLabel: 'Base staking yield',
  note: 'What power earns by itself from the chain’s inflation, without curating or delegating.',
};
const VALIDATOR_WORDING: Wording = {
  staked: 'Staked',
  next: 'Unbonding',
  entries: ['validator', 'validators'],
  at: '',
  yieldLabel: 'Staking yield',
  note: 'The chain’s rate before the validator’s commission (usually 5–10% of the rewards).',
};
/** Solana's DEXs: the rate is the pace of one day, and says nothing of the prices. */
const POOL_WORDING: Wording = {
  ...DEFAULT_WORDING,
  yieldLabel: 'Yearly return from fees',
  note: 'At the pace of the last 24 hours. What the two tokens gain or lose in price is not counted.',
};
const WORDING: Readonly<Record<string, Wording>> = {
  'orca-dex': POOL_WORDING,
  'raydium-amm': POOL_WORDING,
  'meteora-dlmm': POOL_WORDING,
  'steem-power': POWER_WORDING,
  'hive-power': POWER_WORDING,
  'cosmos-staking': VALIDATOR_WORDING,
  'cro-staking': VALIDATOR_WORDING,
  'thor-bond': { ...DEFAULT_WORDING, staked: 'Bonded', entries: ['node', 'nodes'] },
  'tron-staking': {
    ...DEFAULT_WORDING,
    next: 'Unstaking',
    entries: ['representative voted', 'representatives voted'],
    yieldLabel: 'Staking yield',
    note: 'The chain’s voting and block rewards before the representative’s share (usually 0–20%).',
  },
  'solana-staking': {
    ...DEFAULT_WORDING,
    entries: ['validator', 'validators'],
    yieldLabel: 'Staking yield',
    note: 'The chain’s inflation paid to stakers, before the validator’s commission (usually 0–10%).',
  },
  'ton-staking': {
    ...DEFAULT_WORDING,
    entries: ['pool', 'pools'],
    yieldLabel: 'Staking yield',
    note: 'The rate of your pools, from their last rounds (TonAPI).',
  },
};

export const hasLoan = (position: PositionView): boolean => position.lines.some((l) => l.role === 'borrowed');

/** The words of a position; with a loan, the return is what is left after its cost. */
export function wordingOf(position: PositionView): Wording {
  const wording = WORDING[position.protocol] ?? DEFAULT_WORDING;
  return hasLoan(position) ? { ...wording, yieldLabel: LOAN_YIELD, note: LOAN_NOTE } : wording;
}

export function lineLabel(role: PositionRoleView, position: PositionView): string {
  if (role === 'staked') return wordingOf(position).staked;
  // In a pool they are fees, with or without rewards.
  if (role === 'unclaimed' && position.kind === 'liquidity') return 'To collect';
  return ROLE_LABEL[role];
}

export const shownAmount = (a: { amount: string; symbol: string | null }): string =>
  `${formatAmount(a.amount)} ${a.symbol ?? ''}`.trim();

/** The yearly rate of a row and what it is the rate of. */
export interface ShownRate {
  readonly value: string;
  readonly note: string;
}

const byValue = (a: { valueUsd: string | null }, b: { valueUsd: string | null }): number =>
  Number(b.valueUsd ?? '0') - Number(a.valueUsd ?? '0');

/** The position's own rate; without one (a loan whose cost is not known), that of its largest deposit. */
export function rateOf(position: PositionView): ShownRate | null {
  if (position.apy !== null) {
    return { value: position.apy, note: hasLoan(position) ? 'After the loan' : wordingOf(position).yieldLabel };
  }
  const [line] = position.lines.filter((l) => l.role !== 'borrowed' && l.apy !== null).toSorted(byValue);
  if (line?.apy === undefined || line.apy === null) return null;
  return { value: line.apy, note: `On ${line.symbol ?? 'the deposit'}` };
}

/** What is in the position, in a few words: the amount of its one coin, or the names of its coins. */
export function holdingOf(position: PositionView): string {
  const working = position.lines.filter((l) => l.role === 'staked' || l.role === 'supplied');
  const lines = working.length > 0 ? working : position.lines;
  const [first] = lines;
  if (first === undefined) return '';
  const symbols = new Set(lines.map((l) => l.symbol ?? '?'));
  return lines.length === 1 ? shownAmount(first) : [...symbols].join(' + ');
}

/** A reward earned and not collected yet. */
export interface Reward {
  readonly key: string;
  readonly position: string;
  readonly chainName: string;
  readonly walletLabel: string;
  readonly amount: string;
  readonly valueUsd: string | null;
}

/** What is left to claim, the most valuable first; crumbs are left out like the positions they are in. */
export function rewardsOf(positions: readonly PositionView[]): Reward[] {
  return positions
    .filter((p) => !isSmall(p))
    .flatMap((p) =>
      p.lines.flatMap((l, index) =>
        l.role === 'unclaimed' && Number(l.amount) > 0
          ? [
              {
                key: `${p.walletId}|${p.chainId}|${p.key}|${String(index)}`,
                position: p.label,
                chainName: p.chainName,
                walletLabel: p.walletLabel,
                amount: shownAmount(l),
                valueUsd: l.valueUsd,
              },
            ]
          : [],
      ),
    )
    .toSorted(byValue);
}

/** The loan closest to its liquidation, among the positions with a debt. */
export function weakestLoan(positions: readonly PositionView[]): { label: string; factor: string } | undefined {
  return positions
    .flatMap((p) => {
      const factor = p.health?.factor ?? null;
      return factor === null ? [] : [{ label: p.label, factor }];
    })
    .toSorted((a, b) => Number(a.factor) - Number(b.factor))[0];
}

/** How many loans are close enough to their liquidation to be shown in amber or red. */
export const loansToWatch = (positions: readonly PositionView[]): number =>
  positions.filter((p) => p.health !== null && p.health.factor !== null && healthTone(p.health.factor) !== 'text-ink')
    .length;

/** Below 1 the position can be liquidated: red under 1.1, amber under 1.5. */
export function healthTone(factor: string): string {
  if (Number(factor) < 1.1) return 'text-loss';
  return Number(factor) < 1.5 ? 'text-warn' : 'text-ink';
}

/** A rate is a promise, not a gain: only one that loses money, or earns nothing, looks different. */
export function rateTone(rate: string): string {
  if (Number(rate) === 0) return 'text-mute';
  return Number(rate) < 0 ? 'text-loss' : 'text-ink';
}
