import type { EarnMechanism, EarnSource, PositionView } from '@defigents/api-contract';

/**
 * How the Earn page splits what earns (Fase 3, block 3d, the user's choice of 2026-12-02): one
 * tab per mechanism, and inside each tab one group per ecosystem.
 */
export const MECHANISM_TABS: readonly { mechanism: EarnMechanism; label: string; blurb: string }[] = [
  {
    mechanism: 'staking',
    label: 'Staking',
    blurb: 'Coins locked to secure a network: Steem/Hive Power, liquid staking.',
  },
  {
    mechanism: 'delegation',
    label: 'Delegations',
    blurb: 'Power lent to an account that pays you for it, with the yearly return it gives.',
  },
  { mechanism: 'lending', label: 'Lending', blurb: 'Deposits and loans on lending protocols, savings interest.' },
  { mechanism: 'liquidity', label: 'Liquidity & farming', blurb: 'Liquidity pools and farms, with their rewards.' },
];

/** Positions kinds shown in each tab (delegations come from the entries of staking positions). */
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
