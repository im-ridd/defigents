import type { FeesResponse } from '@defigents/api-contract';
import {
  addDecimals,
  amount,
  compareDecimals,
  decimal,
  divideDecimals,
  roundDecimal,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import { shareOf } from './composition.ts';
import type { FeeRow } from './fee-repository.ts';

/**
 * Network fees the wallets paid (Fase 4b): each at the dollar price of its day, summed per network
 * and per month. Pure: prices are given.
 */
export interface FeesInput {
  /** Oldest first. */
  readonly rows: readonly FeeRow[];
  /** Decimals of the fee assets; a fee in an asset without them counts as unpriced. */
  readonly decimals: ReadonlyMap<string, number>;
  /** Dollar price of an asset at a moment, if known. */
  readonly priceAt: (assetId: string, at: Date) => DecimalString | undefined;
  readonly now: Date;
}

const ZERO = decimal('0');
const DAY_MS = 86_400_000;
const RECENT_DAYS = 30;
/** Fees are small: four decimals keep a tenth of a cent. */
const PLACES = 4;

interface Tally {
  value: DecimalString;
  transactions: number;
}

interface NetworkTally extends Tally {
  readonly name: string;
}

const tally = (): Tally => ({ value: ZERO, transactions: 0 });
const monthOf = (at: Date): string => at.toISOString().slice(0, 7);

/** The dollar value of a fee on its day, undefined without a price or decimals. */
function feeValue(row: FeeRow, input: FeesInput): DecimalString | undefined {
  const decimals = input.decimals.get(row.feeAssetId);
  const price = input.priceAt(row.feeAssetId, row.ts);
  if (decimals === undefined || price === undefined) return undefined;
  return valueOf(amount(BigInt(row.fee), decimals), price);
}

/** Every month from `first` to `last`, as `YYYY-MM`. */
function monthsBetween(first: Date, last: Date): string[] {
  const out: string[] = [];
  const cursor = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1));
  const end = monthOf(last);
  while (monthOf(cursor) <= end) {
    out.push(monthOf(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return out;
}

class FeeTotals {
  readonly all = tally();
  readonly failed = tally();
  readonly recent = tally();
  readonly networks = new Map<string, NetworkTally>();
  readonly months = new Map<string, DecimalString>();
  transactions = 0;
  unpriced = 0;
  readonly #recentFrom: number;

  constructor(now: Date) {
    this.#recentFrom = now.getTime() - RECENT_DAYS * DAY_MS;
  }

  add(row: FeeRow, usd: DecimalString | undefined): void {
    this.transactions += 1;
    const network = this.#network(row);
    network.transactions += 1;
    if (row.failed) this.failed.transactions += 1;
    if (usd === undefined) {
      this.unpriced += 1;
      return;
    }
    network.value = addDecimals(network.value, usd);
    this.#count(this.all, usd);
    if (row.failed) this.failed.value = addDecimals(this.failed.value, usd);
    if (row.ts.getTime() >= this.#recentFrom) this.#count(this.recent, usd);
    const month = monthOf(row.ts);
    this.months.set(month, addDecimals(this.months.get(month) ?? ZERO, usd));
  }

  #count(into: Tally, usd: DecimalString): void {
    into.value = addDecimals(into.value, usd);
    into.transactions += 1;
  }

  #network(row: FeeRow): NetworkTally {
    let network = this.networks.get(row.chainId);
    if (!network) {
      network = { name: row.chainName, ...tally() };
      this.networks.set(row.chainId, network);
    }
    return network;
  }
}

const round = (value: DecimalString): DecimalString => roundDecimal(value, PLACES);

export function networkFees(input: FeesInput): FeesResponse {
  const totals = new FeeTotals(input.now);
  for (const row of input.rows) totals.add(row, feeValue(row, input));
  const first = input.rows[0];
  const total = totals.all.value;
  const average =
    totals.all.transactions === 0 ? undefined : divideDecimals(total, decimal(String(totals.all.transactions)), 6);
  const networks = [...totals.networks]
    .map(([chainId, n]) => ({
      chainId,
      name: n.name,
      valueUsd: round(n.value),
      share: shareOf(n.value, total),
      transactions: n.transactions,
    }))
    .toSorted((a, b) => compareDecimals(b.valueUsd, a.valueUsd) || b.transactions - a.transactions);
  return {
    totalUsd: round(total),
    transactions: totals.transactions,
    averageUsd: average ?? null,
    last30DaysUsd: round(totals.recent.value),
    failed: { valueUsd: round(totals.failed.value), transactions: totals.failed.transactions },
    unpriced: totals.unpriced,
    since: first ? first.ts.toISOString() : null,
    networks,
    months: first
      ? monthsBetween(first.ts, input.now).map((month) => ({
          month,
          valueUsd: round(totals.months.get(month) ?? ZERO),
        }))
      : [],
  };
}
