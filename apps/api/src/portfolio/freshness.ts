import {
  addDecimals,
  amount,
  compareDecimals,
  decimal,
  MANUAL_COINS,
  valueOf,
  type DecimalString,
} from '@defigents/core';
import { isSpam, type AssetMeta, type Holding } from './valuation.ts';

/** A network with funds is read every hour: past this it has missed at least two rounds. */
const LATE_MS = 3 * 3_600_000;
/** What moves a total shown to the cent; a chain worth less is dust. */
const FUNDS_USD = decimal('0.01');
const ZERO = decimal('0');

/** Holdings entered by hand are never read, so they are never old. */
const MANUAL_CHAINS: ReadonlySet<string> = new Set(MANUAL_COINS.map((c) => c.chainId));

export interface ChainReading {
  readonly chainId: string;
  readonly readAt: Date;
}

export interface FreshnessInput {
  readonly holdings: readonly Holding[];
  /** When each network was last read, with or without balances. */
  readonly readings: readonly ChainReading[];
  readonly prices: ReadonlyMap<string, DecimalString>;
  readonly meta: ReadonlyMap<string, AssetMeta>;
  readonly chainNames: ReadonlyMap<string, string>;
  readonly now: Date;
}

export interface Freshness {
  /**
   * Oldest reading among the networks with funds; without funds, the latest reading of any network.
   * Null when no network was read.
   */
  readonly asOf: Date | null;
  /** Networks with funds not read for hours, the oldest first. */
  readonly late: readonly { chainId: string; name: string; since: Date }[];
}

/**
 * How recent the total is (pure): each wallet's network counts when it holds funds. The empty ones
 * are read once a day and change nothing.
 */
export function freshness(input: FreshnessInput): Freshness {
  const oldest = new Map<string, Date>();
  for (const own of Map.groupBy(input.holdings, (h) => `${h.walletId}|${h.chainId}`).values()) {
    const [first] = own;
    if (!first || MANUAL_CHAINS.has(first.chainId) || compareDecimals(worth(own, input), FUNDS_USD) < 0) continue;
    const known = oldest.get(first.chainId);
    if (known === undefined || first.ts < known) oldest.set(first.chainId, first.ts);
  }
  const chains = [...oldest]
    .map(([chainId, since]) => ({ chainId, name: input.chainNames.get(chainId) ?? chainId, since }))
    .sort((a, b) => a.since.getTime() - b.since.getTime());
  return {
    asOf: chains[0]?.since ?? latest(input.readings),
    late: chains.filter((c) => input.now.getTime() - c.since.getTime() > LATE_MS),
  };
}

function latest(readings: readonly ChainReading[]): Date | null {
  const times = readings.filter((r) => !MANUAL_CHAINS.has(r.chainId)).map((r) => r.readAt.getTime());
  return times.length === 0 ? null : new Date(Math.max(...times));
}

/** What holdings add to the total: spam and tokens without a price nothing. */
function worth(holdings: readonly Holding[], { prices, meta }: FreshnessInput): DecimalString {
  return holdings.reduce<DecimalString>((sum, h) => {
    const price = prices.get(h.assetId);
    const known = meta.get(h.assetId);
    if (price === undefined || (known !== undefined && isSpam(known))) return sum;
    return addDecimals(sum, valueOf(amount(h.raw, h.decimals), price));
  }, ZERO);
}
