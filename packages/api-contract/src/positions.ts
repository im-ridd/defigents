import { z } from 'zod';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/** Positions of the wallets (Fase 3): staking, delegations, lending, liquidity. */
export const positionsQuery = z.object({ walletId: uuid.optional() });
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
  lines: z.array(shownAmount.extend({ role: positionRole })),
  /** Counterparties, e.g. the accounts the power is delegated to, largest first. */
  /**
   * Delegations, per account. `apr`: yearly return in percent of a delegation to a paying service
   * (e.g. cur8), from its payouts of the last 30 days; null otherwise.
   */
  entries: z.array(shownAmount.extend({ name: z.string(), apr: decimalString.nullable() })),
  /** The next scheduled change, e.g. the next power down payment. */
  next: shownAmount.extend({ at: isoDate }).nullable(),
  /** Loans (Aave v3): health factor (null without debt; below 1 means liquidation), collateral and debt in USD. */
  health: z
    .object({ factor: decimalString.nullable(), collateralUsd: decimalString, debtUsd: decimalString })
    .nullable(),
  updatedAt: isoDate,
});
export type PositionView = z.infer<typeof positionView>;

export const positionsResponse = z.object({ positions: z.array(positionView) });
export type PositionsResponse = z.infer<typeof positionsResponse>;
