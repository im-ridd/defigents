import type {
  AirdropAlertKind,
  AirdropAlertView,
  AirdropDeadline,
  AirdropStatus,
  ClaimableRewardView,
  TrackingState,
} from '@defigents/api-contract';
import {
  amount,
  compareDecimals,
  decimal,
  formatUnits,
  roundDecimal,
  sumDecimals,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import { sortedDeadlines, utcDay } from './airdrop-views.ts';

/**
 * Alerts of the airdrops (Fase 2 A6, ADR 0037): what needs doing on the cards a workspace tracks
 * (a claim open, a snapshot announced, a deadline in the next days) and the rewards its wallets can
 * claim. Pure: the service reads, this decides.
 */

/** Deadlines alerted from today up to this many days ahead. */
export const DEADLINE_DAYS = 7;
const DAY_MS = 86_400_000;
const CENTS = 2;

/** A card the workspace tracks, as the alerts need it. */
export interface AlertCard {
  readonly id: string;
  readonly name: string;
  readonly status: AirdropStatus;
  readonly deadlines: readonly AirdropDeadline[];
  readonly state: TrackingState;
}

const KIND_ORDER: Readonly<Record<AirdropAlertKind, number>> = { claim: 0, snapshot: 1, deadline: 2 };

const STATUS_ALERT: Partial<Record<AirdropStatus, AirdropAlertKind>> = { claim: 'claim', snapshot: 'snapshot' };

/** The key of an alert: a deadline moved or renamed is a new one. */
export function alertKey(kind: AirdropAlertKind, projectId: string, deadline?: AirdropDeadline): string {
  return deadline ? `${kind}:${projectId}:${deadline.date}:${deadline.what}` : `${kind}:${projectId}`;
}

function cardAlerts(card: AlertCard, today: string, last: string): AirdropAlertView[] {
  const base = { projectId: card.id, name: card.name };
  const alerts: AirdropAlertView[] = [];
  const kind = STATUS_ALERT[card.status];
  if (kind) alerts.push({ ...base, key: alertKey(kind, card.id), kind, deadline: null });
  for (const deadline of sortedDeadlines(card.deadlines)) {
    if (deadline.date < today || deadline.date > last) continue;
    alerts.push({ ...base, key: alertKey('deadline', card.id, deadline), kind: 'deadline', deadline });
  }
  return alerts;
}

function byUrgency(a: AirdropAlertView, b: AirdropAlertView): number {
  return (
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    (a.deadline?.date ?? '').localeCompare(b.deadline?.date ?? '') ||
    a.name.localeCompare(b.name)
  );
}

/** The alerts of the cards tracked (skipped ones left out), the dismissed ones left out, most urgent first. */
export function airdropAlerts(
  cards: readonly AlertCard[],
  dismissed: ReadonlySet<string>,
  now: Date,
): AirdropAlertView[] {
  const today = utcDay(now);
  const last = utcDay(new Date(now.getTime() + DEADLINE_DAYS * DAY_MS));
  return cards
    .filter((card) => card.state !== 'skipped')
    .flatMap((card) => cardAlerts(card, today, last))
    .filter((alert) => !dismissed.has(alert.key))
    .toSorted(byUrgency);
}

/** A reward as stored: amounts in the token's base units. */
export interface RewardRow {
  readonly walletId: string;
  readonly walletLabel: string;
  readonly address: string;
  readonly chainId: string;
  readonly assetId: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly claimable: string;
  readonly pending: string;
  readonly priceUsd: string | null;
  readonly checkedAt: Date;
}

function rewardView(row: RewardRow, chainNames: ReadonlyMap<string, string>): ClaimableRewardView {
  const claimable = amount(BigInt(row.claimable), row.decimals);
  return {
    walletId: row.walletId,
    walletLabel: row.walletLabel,
    address: row.address,
    chainId: row.chainId,
    chainName: chainNames.get(row.chainId) ?? row.chainId,
    assetId: row.assetId,
    symbol: row.symbol,
    claimable: formatUnits(claimable),
    pending: formatUnits(amount(BigInt(row.pending), row.decimals)),
    valueUsd: row.priceUsd === null ? null : roundDecimal(valueOf(claimable, decimal(row.priceUsd)), CENTS),
    checkedAt: row.checkedAt.toISOString(),
  };
}

/** The biggest value first, the unpriced last, then by symbol. */
function byValue(a: ClaimableRewardView, b: ClaimableRewardView): number {
  if (a.valueUsd === null || b.valueUsd === null) {
    return Number(a.valueUsd === null) - Number(b.valueUsd === null) || a.symbol.localeCompare(b.symbol);
  }
  return compareDecimals(decimal(b.valueUsd), decimal(a.valueUsd)) || a.symbol.localeCompare(b.symbol);
}

/** The rewards waiting, the biggest first, and what those claimable now are worth. */
export function rewardsView(
  rows: readonly RewardRow[],
  chainNames: ReadonlyMap<string, string>,
): { rewards: ClaimableRewardView[]; rewardsValueUsd: DecimalString } {
  const rewards = rows.map((row) => rewardView(row, chainNames)).toSorted(byValue);
  const values = rewards.flatMap((r) => (r.valueUsd === null ? [] : [decimal(r.valueUsd)]));
  return { rewards, rewardsValueUsd: roundDecimal(sumDecimals(values), CENTS) };
}
