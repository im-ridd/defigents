import type { AssetHolding, PortfolioResponse } from '@defigents/api-contract';
import {
  addDecimals,
  amount,
  compareDecimals,
  decimal,
  divideDecimals,
  ExactSum,
  formatUnits,
  parseUnits,
  looksLikeSpam,
  parseDecimal,
  roundDecimal,
  sumDecimals,
  valueOf,
  type DecimalString,
  type ParsedDecimal,
} from '@defigents/core';
import { groupCoins } from './coins.ts';
import type { DisplayUnit } from './power-units.ts';

/**
 * Valuation of a workspace's holdings (pure: no I/O). Amounts and values stay exact decimals
 * (ADR 0003); only totals shown to the user are rounded to cents.
 */
export interface Holding {
  readonly walletId: string;
  readonly chainId: string;
  readonly assetId: string;
  readonly raw: bigint;
  readonly decimals: number;
  readonly ts: Date;
}

export interface AssetMeta {
  readonly symbol: string | null;
  readonly name: string | null;
  readonly logoUrl: string | null;
  readonly spam: boolean | null;
}

export interface ValuationInput {
  readonly holdings: readonly Holding[];
  readonly prices: ReadonlyMap<string, DecimalString>;
  /** Prices of 24 hours ago, for the day's change; assets without one show no change. */
  readonly pricesDayAgo?: ReadonlyMap<string, DecimalString> | undefined;
  readonly meta: ReadonlyMap<string, AssetMeta>;
  readonly chainNames: ReadonlyMap<string, string>;
  readonly wallets: ReadonlyMap<string, string>;
  /** List spam and unpriced tokens too (they never count in the totals). */
  readonly includeHidden: boolean;
  /** Assets shown in another asset's unit (Steem/Hive Power in STEEM/HIVE); the value does not change. */
  readonly units?: ReadonlyMap<string, DisplayUnit> | undefined;
}

const CENTS = 2;
const NO_META: AssetMeta = { symbol: null, name: null, logoUrl: null, spam: null };

interface AssetGroup {
  readonly assetId: string;
  readonly chainId: string;
  raw: bigint;
  readonly decimals: number;
  readonly perWallet: Map<string, bigint>;
}

function groupByAsset(holdings: readonly Holding[]): AssetGroup[] {
  const groups = new Map<string, AssetGroup>();
  for (const h of holdings) {
    const group = groups.get(h.assetId) ?? {
      assetId: h.assetId,
      chainId: h.chainId,
      raw: 0n,
      decimals: h.decimals,
      perWallet: new Map<string, bigint>(),
    };
    group.raw += h.raw;
    group.perWallet.set(h.walletId, (group.perWallet.get(h.walletId) ?? 0n) + h.raw);
    groups.set(h.assetId, group);
  }
  return [...groups.values()];
}

/** A provider verdict wins; without one, the heuristic on symbol and name decides (ADR 0012). */
export function isSpam(meta: AssetMeta): boolean {
  return meta.spam ?? looksLikeSpam(meta);
}

/** Native coins (`slip44`) always have a market; an unpriced token is almost always a worthless airdrop. */
function isNative(assetId: string): boolean {
  return assetId.includes('/slip44:');
}

type Visibility = 'shown' | 'spam' | 'unpriced';

function visibility(assetId: string, meta: AssetMeta, price: DecimalString | undefined): Visibility {
  if (isSpam(meta)) return 'spam';
  return price === undefined && !isNative(assetId) ? 'unpriced' : 'shown';
}

function priced(raw: bigint, decimals: number, price: DecimalString | undefined): DecimalString | null {
  return price === undefined ? null : valueOf(amount(raw, decimals), price);
}

/** Display decimals of an amount shown in another unit (the native coins of Steem and Hive have 3). */
const UNIT_DECIMALS = 3;

/**
 * The holding in the unit it is shown in: quantity × (its price / the unit's price), so the value
 * stays exactly the one of the stored asset. Display only.
 */
function inUnit(holding: AssetHolding, unit: DisplayUnit, unitPrice: DecimalString | undefined): AssetHolding {
  const price = holding.priceUsd;
  const perUnit = price === null || unitPrice === undefined ? undefined : divideDecimals(decimal(price), unitPrice, 18);
  if (perUnit === undefined) return holding;
  const convert = (value: string): DecimalString =>
    roundDecimal(valueOf({ raw: toRaw(value), decimals: RAW_DECIMALS }, perUnit), UNIT_DECIMALS);
  return {
    ...holding,
    symbol: unit.symbol,
    amount: convert(holding.amount),
    decimals: null,
    priceUsd: unitPrice ?? null,
    wallets: holding.wallets.map((w) => ({ ...w, amount: convert(w.amount) })),
  };
}

/** Decimals used to carry a formatted amount back into exact arithmetic. */
const RAW_DECIMALS = 18;
const toRaw = (value: string): bigint => parseUnits(value, RAW_DECIMALS).raw;

/** Value now minus the same amount at the price of a day ago: what the market did today. */
function dayChange(
  group: AssetGroup,
  price: DecimalString | undefined,
  dayAgo: DecimalString | undefined,
): DecimalString | null {
  if (price === undefined || dayAgo === undefined) return null;
  const held = amount(group.raw, group.decimals);
  const before = valueOf(held, dayAgo);
  return addDecimals(valueOf(held, price), decimal(before.startsWith('-') ? before.slice(1) : `-${before}`));
}

function toHolding(
  group: AssetGroup,
  meta: AssetMeta,
  price: DecimalString | undefined,
  dayAgo?: DecimalString,
): AssetHolding {
  return {
    assetId: group.assetId,
    chainId: group.chainId,
    ...meta,
    spam: isSpam(meta),
    amount: formatUnits(amount(group.raw, group.decimals)),
    decimals: group.decimals,
    priceUsd: price ?? null,
    valueUsd: priced(group.raw, group.decimals, price),
    change24hUsd: dayChange(group, price, dayAgo),
    wallets: [...group.perWallet].map(([walletId, raw]) => ({
      walletId,
      amount: formatUnits(amount(raw, group.decimals)),
      valueUsd: priced(raw, group.decimals, price),
    })),
  };
}

function addTo(totals: Map<string, DecimalString[]>, key: string, value: DecimalString): void {
  totals.set(key, [...(totals.get(key) ?? []), value]);
}

const ZERO = decimal('0');

/** Highest value first; unpriced assets last. Exact comparison, no floats. */
function byValueDesc<T extends { valueUsd: string | null }>(a: T, b: T): number {
  return compareDecimals(decimal(b.valueUsd ?? ZERO), decimal(a.valueUsd ?? ZERO));
}

/**
 * Totals per chain and wallet, assets sorted by value. Spam never counts; spam and unpriced
 * tokens are also left out of the list unless asked.
 */
export function valuePortfolio(
  input: ValuationInput,
): Omit<PortfolioResponse, 'asOf' | 'late' | 'rates' | 'ratesDayAgo' | 'venues'> {
  const assets: AssetHolding[] = [];
  const byChain = new Map<string, DecimalString[]>();
  const byWallet = new Map<string, DecimalString[]>();
  const hidden = { spam: 0, unpriced: 0 };
  for (const group of groupByAsset(input.holdings)) {
    const meta = input.meta.get(group.assetId) ?? NO_META;
    const price = input.prices.get(group.assetId);
    const seen = visibility(group.assetId, meta, price);
    if (seen !== 'shown') hidden[seen] += 1;
    const unit = input.units?.get(group.assetId);
    const holding = toHolding(group, meta, price, input.pricesDayAgo?.get(group.assetId));
    const shown = unit ? inUnit(holding, unit, input.prices.get(unit.nativeAssetId)) : holding;
    if (seen === 'shown' || input.includeHidden) assets.push(shown);
    if (seen === 'spam' || price === undefined) continue;
    addTo(byChain, group.chainId, valueOf(amount(group.raw, group.decimals), price));
    for (const [walletId, raw] of group.perWallet)
      addTo(byWallet, walletId, valueOf(amount(raw, group.decimals), price));
  }
  const cents = (values: DecimalString[]): DecimalString => roundDecimal(sumDecimals(values), CENTS);
  return {
    totalUsd: cents([...byChain.values()].flat()),
    byChain: [...byChain]
      .map(([chainId, values]) => ({
        chainId,
        name: input.chainNames.get(chainId) ?? chainId,
        valueUsd: cents(values),
      }))
      .sort(byValueDesc),
    byWallet: [...input.wallets]
      .map(([walletId, label]) => ({ walletId, label, valueUsd: cents(byWallet.get(walletId) ?? []) }))
      .sort(byValueDesc),
    assets: assets.toSorted(byValueDesc),
    coins: groupCoins(assets),
    unpriced: assets.filter((a) => a.valueUsd === null && isNative(a.assetId)).length,
    hidden,
  };
}

/** One state per (wallet, chain): what was held at the latest covered snapshot. */
export interface ChainState {
  readonly walletId: string;
  readonly chainId: string;
  readonly bucket: number;
  readonly balances: readonly { assetId: string; raw: bigint; decimals: number }[];
}

export interface HistoryInput {
  /** Bucket start times, ascending. */
  readonly buckets: readonly Date[];
  /** States per bucket index (-1 = carried in from before the range). */
  readonly states: readonly ChainState[];
  /** Prices per asset and bucket index (-1 = carried in). */
  readonly prices: readonly { assetId: string; bucket: number; usd: DecimalString }[];
  readonly spam: ReadonlySet<string>;
}

/**
 * Total value at each bucket: every (wallet, chain) keeps its last known state and every asset its
 * last known price (carry forward), so a provider gap never looks like a drop to zero.
 * Buckets before the first known state are left out.
 */
export function valueHistory(input: HistoryInput): { index: number; totalUsd: DecimalString }[] {
  const states = new Map<string, ChainState>();
  const prices = new Map<string, ParsedDecimal>();
  const statesAt = Map.groupBy(input.states, (s) => s.bucket);
  const pricesAt = Map.groupBy(input.prices, (p) => p.bucket);
  const apply = (i: number): void => {
    for (const s of statesAt.get(i) ?? []) states.set(`${s.walletId}|${s.chainId}`, s);
    for (const p of pricesAt.get(i) ?? []) prices.set(p.assetId, parseDecimal(p.usd));
  };
  apply(-1);
  const points: { index: number; totalUsd: DecimalString }[] = [];
  for (let i = 0; i < input.buckets.length; i++) {
    apply(i);
    if (states.size === 0) continue;
    const total = new ExactSum();
    for (const s of states.values()) {
      for (const b of s.balances) {
        const price = prices.get(b.assetId);
        if (!input.spam.has(b.assetId) && price !== undefined) total.addValue(amount(b.raw, b.decimals), price);
      }
    }
    points.push({ index: i, totalUsd: roundDecimal(total.total(), CENTS) });
  }
  return points;
}
