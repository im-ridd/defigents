/**
 * What counts as income on the Earn page (Fase 3, block 3d). Steem/Hive content rewards (author,
 * curation, beneficiary) stay in balances and in the history, but are not staking income: they
 * are left out of Earn. Delegation services' payouts arrive as `delegation` rewards, with the
 * paying account as counterparty (recognised by the Steem/Hive history, by sender and memo).
 */

/** Chain reward types that are not income from staking. */
export const CONTENT_REWARD_TYPES: readonly string[] = ['author', 'curation', 'benefactor'];

/** Reward type of a delegation service's payouts. */
export const DELEGATION_TYPE = 'delegation';

export const MECHANISMS = ['staking', 'delegation', 'lending', 'liquidity'] as const;
export type Mechanism = (typeof MECHANISMS)[number];

/** Witness block rewards secure the network (staking); savings interest is lending. */
const MECHANISM_OF_TYPE: Readonly<Record<string, Mechanism>> = {
  [DELEGATION_TYPE]: 'delegation',
  producer: 'staking',
  interest: 'lending',
};

export function mechanismOf(type: string): Mechanism {
  return MECHANISM_OF_TYPE[type] ?? 'staking';
}
