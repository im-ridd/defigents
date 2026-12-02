import {
  amount,
  compareDecimals,
  decimal,
  divideDecimals,
  roundDecimal,
  sumDecimals,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import type { RewardRow } from './earn-repository.ts';
import { rewardType } from './earn-service.ts';
import { DELEGATION_TYPE } from './income-sources.ts';

/** Payouts of this many days give the yearly rate of a delegation. */
export const APR_WINDOW_DAYS = 30;
/** Fewer days of payouts say too little about the yearly rate. */
const MIN_DAYS = 7;
const DAY_MS = 86_400_000;
const PERCENT_DAYS = amount(36_500n, 0);
const ZERO = decimal('0');

/** What a payer sent to one wallet in the window, valued at today's prices. */
export interface DelegationIncome {
  readonly usd: DecimalString;
  /** Days covered: the window, or less when the payouts started later. */
  readonly days: number;
}

export const incomeKey = (walletId: string, chainId: string, account: string): string =>
  `${walletId}|${chainId}|${account}`;

/**
 * Payouts in the window per (wallet, network, payer). Valued at today's prices, so they compare
 * with today's value of the delegation; assets without a price are left out.
 */
export function delegationIncome(
  rows: readonly RewardRow[],
  prices: ReadonlyMap<string, DecimalString>,
  now: Date,
): Map<string, DelegationIncome> {
  const groups = new Map<string, { values: DecimalString[]; first: string }>();
  for (const row of rows) {
    const price = prices.get(row.assetId);
    const payout = rewardType(row.hash) === DELEGATION_TYPE;
    if (!payout || row.counterparty === null || row.decimals === null || price === undefined) continue;
    const key = incomeKey(row.walletId, row.chainId, row.counterparty);
    const group = groups.get(key) ?? { values: [], first: row.day };
    group.values.push(valueOf(amount(row.delta, row.decimals), price));
    if (row.day < group.first) group.first = row.day;
    groups.set(key, group);
  }
  const income = new Map<string, DelegationIncome>();
  for (const [key, group] of groups) {
    const since = Math.ceil((now.getTime() - Date.parse(`${group.first}T00:00:00Z`)) / DAY_MS);
    income.set(key, { usd: sumDecimals(group.values), days: Math.min(APR_WINDOW_DAYS, Math.max(1, since)) });
  }
  return income;
}

/**
 * Yearly return of a delegation in percent (two decimals): the window's payouts over the
 * delegated value, scaled to a year. Null with too few days or nothing delegated.
 */
export function delegationApr(
  income: DelegationIncome | undefined,
  delegatedUsd: DecimalString | null,
): DecimalString | null {
  if (income === undefined || delegatedUsd === null || income.days < MIN_DAYS) return null;
  if (compareDecimals(delegatedUsd, ZERO) <= 0) return null;
  const percent = divideDecimals(
    valueOf(PERCENT_DAYS, income.usd),
    valueOf(amount(BigInt(income.days), 0), delegatedUsd),
    6,
  );
  return percent === undefined ? null : roundDecimal(percent, 2);
}
