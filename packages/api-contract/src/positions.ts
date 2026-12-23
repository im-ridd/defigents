import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString, walletScopeQuery } from './portfolio.ts';

/** Positions of the wallets (Fase 3): staking, delegations, lending, liquidity. */
export const positionsQuery = walletScopeQuery;
export type PositionsQuery = z.input<typeof positionsQuery>;

/** An amount as shown (Steem/Hive Power in SP/HP) and its value today. */
const shownAmount = z.object({
  assetId: z.string(),
  symbol: z.string().nullable(),
  amount: decimalString,
  valueUsd: decimalString.nullable(),
});

export const positionRole = z.enum([
  'staked',
  'delegated-out',
  'delegated-in',
  'unclaimed',
  'unstaking',
  'supplied',
  'borrowed',
]);
export type PositionRoleView = z.infer<typeof positionRole>;

export const positionView = z.object({
  walletId: uuid,
  walletLabel: z.string(),
  chainId: z.string(),
  chainName: z.string(),
  key: z.string(),
  kind: z.string(),
  protocol: z.string(),
  label: z.string(),
  /**
   * `apy`: yearly yield in percent of the pool the line earns in (DefiLlama), when known; on a
   * `borrowed` line, what the loan costs per year (negative when borrowers are paid more than that).
   */
  lines: z.array(shownAmount.extend({ role: positionRole, apy: decimalString.nullable() })),
  /** Counterparties, e.g. the accounts the power is delegated to, largest first. */
  /**
   * Delegations, per account. `apr`: yearly return in percent of a delegation to a paying service
   * (e.g. cur8), from its payouts of the last 30 days; null otherwise.
   */
  entries: z.array(shownAmount.extend({ name: z.string(), apr: decimalString.nullable() })),
  /** The next scheduled change, e.g. the next power down payment. */
  next: shownAmount.extend({ at: isoDate }).nullable(),
  /** Loans (Aave v3, Kamino, Jupiter Lend): health factor (null without debt; below 1 means liquidation), collateral and debt in USD. */
  health: z
    .object({ factor: decimalString.nullable(), collateralUsd: decimalString, debtUsd: decimalString })
    .nullable(),
  /** What it is worth: holdings and rewards minus debt. */
  valueUsd: decimalString,
  /** Yearly return in percent (earning lines weighted by value; Power: paid delegations over all of it). */
  apy: decimalString.nullable(),
  updatedAt: isoDate,
});
export type PositionView = z.infer<typeof positionView>;

export const positionsResponse = z.object({
  positions: z.array(positionView),
  /** Everything in Earn: total value, the part with a known return, and its weighted yearly return. */
  summary: z.object({ valueUsd: decimalString, ratedUsd: decimalString, apy: decimalString.nullable() }),
});
export type PositionsResponse = z.infer<typeof positionsResponse>;
